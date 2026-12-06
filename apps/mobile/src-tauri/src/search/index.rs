//! On-demand local compressed text index for multi-document search (Q2).
//!
//! Security & privacy invariants (Q4 / decisions 0016, 0201):
//! - Stored under `<app_data>/search-index/` with OS cloud backup exclusion (`isExcludedFromBackup`).
//! - Strictly isolated from AI (`ai_readable = false`); `MobileAiService` has no handle to this index.
//! - Never caches encrypted or distribution documents.
//! - Automatically purges all entries for a folder when that folder is unlinked, evicts entries
//!   unused for > 30 days, and trims LRU entries above the soft budget.

use crate::search::types::{ExtractedBlock, SearchIndexStats};
use crate::storage::recent::now_millis;
use flate2::Compression;
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri_plugin_ieum_mobile::fs::NativeFileBridge;

pub const SEARCH_INDEX_DIR_NAME: &str = "search-index";
const INDEX_VERSION: u32 = 1;
const STALE_TTL_MS: u64 = 30 * 24 * 60 * 60 * 1000; // 30 days
const SOFT_BUDGET_BYTES: u64 = 128 * 1024 * 1024; // 128 MiB soft LRU ceiling
/// Skip caching single huge documents (> 4 MiB extracted text) so one giant log/dump does not
/// spend seconds compressing or evict hundreds of normal documents from the index.
const MAX_INDEX_ENTRY_RAW_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IndexedDocStatus {
    Ok,
    ScannedPdf,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IndexEntryMeta {
    doc_key: String,
    scope_id: String,
    size_bytes: u64,
    modified_ms: i64,
    indexed_at_ms: u64,
    last_accessed_ms: u64,
    compressed_bytes: u64,
    status: IndexedDocStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IndexManifest {
    version: u32,
    /// Explicitly documents that this index contains unredacted user text and is NEVER readable by AI.
    ai_readable: bool,
    entries: HashMap<String, IndexEntryMeta>,
}

impl Default for IndexManifest {
    fn default() -> Self {
        Self {
            version: INDEX_VERSION,
            ai_readable: false,
            entries: HashMap::new(),
        }
    }
}

pub enum IndexLookup {
    Blocks(Vec<ExtractedBlock>),
    ScannedPdf,
    Miss,
}

pub struct SearchIndex {
    root_dir: PathBuf,
    docs_dir: PathBuf,
    manifest_path: PathBuf,
    manifest: Mutex<IndexManifest>,
}

impl SearchIndex {
    pub fn open(app_data_dir: &Path, bridge: Option<&dyn NativeFileBridge>) -> Self {
        let root_dir = app_data_dir.join(SEARCH_INDEX_DIR_NAME);
        let docs_dir = root_dir.join("docs");
        let manifest_path = root_dir.join("manifest.json");
        let _ = fs::create_dir_all(&docs_dir);
        if let Some(b) = bridge {
            let _ = b.exclude_from_backup(&root_dir);
        }
        let manifest = load_manifest(&manifest_path);
        let index = Self {
            root_dir,
            docs_dir,
            manifest_path,
            manifest: Mutex::new(manifest),
        };
        index.evict_stale();
        index
    }

    pub fn dir(&self) -> &Path {
        &self.root_dir
    }

    fn doc_path(&self, doc_key: &str) -> PathBuf {
        // `doc_key` is a hex digest from `persistent_doc_key`; sanitize defensively.
        let safe: String = doc_key
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        self.docs_dir.join(format!("{safe}.z"))
    }

    /// Looks up cached extracted blocks for `(doc_key, size_bytes, modified_ms)`.
    /// Returns `IndexLookup::Miss` if metadata differs or payload is missing/corrupt.
    pub fn get(&self, doc_key: &str, size_bytes: Option<u64>, modified_ms: Option<i64>) -> IndexLookup {
        let (Some(size), Some(mtime)) = (size_bytes, modified_ms) else {
            return IndexLookup::Miss;
        };
        let status = {
            let mut guard = self.manifest.lock().unwrap();
            let Some(meta) = guard.entries.get_mut(doc_key) else {
                return IndexLookup::Miss;
            };
            if meta.size_bytes != size || meta.modified_ms != mtime {
                return IndexLookup::Miss;
            }
            meta.last_accessed_ms = now_millis();
            meta.status
        };

        if status == IndexedDocStatus::ScannedPdf {
            return IndexLookup::ScannedPdf;
        }

        let path = self.doc_path(doc_key);
        let Ok(compressed) = fs::read(&path) else {
            self.remove_doc(doc_key);
            return IndexLookup::Miss;
        };
        let mut decoder = DeflateDecoder::new(compressed.as_slice());
        let mut raw = Vec::new();
        if decoder.read_to_end(&mut raw).is_err() {
            self.remove_doc(doc_key);
            return IndexLookup::Miss;
        }
        match serde_json::from_slice::<Vec<ExtractedBlock>>(&raw) {
            Ok(blocks) => IndexLookup::Blocks(blocks),
            Err(_) => {
                self.remove_doc(doc_key);
                IndexLookup::Miss
            }
        }
    }

    /// Stores extracted blocks for a non-encrypted, non-distribution document.
    pub fn put_blocks(
        &self,
        doc_key: &str,
        scope_id: &str,
        size_bytes: Option<u64>,
        modified_ms: Option<i64>,
        blocks: &[ExtractedBlock],
    ) {
        let (Some(size), Some(mtime)) = (size_bytes, modified_ms) else {
            return;
        };
        let estimated_text_bytes: usize = blocks.iter().map(|b| b.text.len()).sum();
        if estimated_text_bytes > MAX_INDEX_ENTRY_RAW_BYTES {
            return;
        }
        let Ok(json) = serde_json::to_vec(blocks) else {
            return;
        };
        if json.len() > MAX_INDEX_ENTRY_RAW_BYTES * 2 {
            return;
        }
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::fast());
        if encoder.write_all(&json).is_err() {
            return;
        }
        let Ok(compressed) = encoder.finish() else {
            return;
        };
        let _ = fs::create_dir_all(&self.docs_dir);
        let path = self.doc_path(doc_key);
        if write_atomic(&path, &compressed).is_err() {
            return;
        }
        let now = now_millis();
        let mut guard = self.manifest.lock().unwrap();
        guard.entries.insert(
            doc_key.to_string(),
            IndexEntryMeta {
                doc_key: doc_key.to_string(),
                scope_id: scope_id.to_string(),
                size_bytes: size,
                modified_ms: mtime,
                indexed_at_ms: now,
                last_accessed_ms: now,
                compressed_bytes: compressed.len() as u64,
                status: IndexedDocStatus::Ok,
            },
        );
        self.trim_budget_locked(&mut guard);
        let _ = save_manifest(&self.manifest_path, &guard);
    }

    /// Caches that a PDF has no text layer (scanned PDF) so repeat searches skip it immediately.
    pub fn put_scanned_pdf(
        &self,
        doc_key: &str,
        scope_id: &str,
        size_bytes: Option<u64>,
        modified_ms: Option<i64>,
    ) {
        let (Some(size), Some(mtime)) = (size_bytes, modified_ms) else {
            return;
        };
        let _ = fs::remove_file(self.doc_path(doc_key));
        let now = now_millis();
        let mut guard = self.manifest.lock().unwrap();
        guard.entries.insert(
            doc_key.to_string(),
            IndexEntryMeta {
                doc_key: doc_key.to_string(),
                scope_id: scope_id.to_string(),
                size_bytes: size,
                modified_ms: mtime,
                indexed_at_ms: now,
                last_accessed_ms: now,
                compressed_bytes: 0,
                status: IndexedDocStatus::ScannedPdf,
            },
        );
        let _ = save_manifest(&self.manifest_path, &guard);
    }

    /// Removes a single document entry (e.g. if a previously indexed document became encrypted).
    pub fn remove_doc(&self, doc_key: &str) {
        let mut guard = self.manifest.lock().unwrap();
        if guard.entries.remove(doc_key).is_some() {
            let _ = fs::remove_file(self.doc_path(doc_key));
            let _ = save_manifest(&self.manifest_path, &guard);
        }
    }

    /// Removes all indexed documents belonging to a linked folder when it is unlinked (Q2).
    pub fn purge_folder(&self, folder_id: &str) {
        let scope = format!("folder:{folder_id}");
        let mut guard = self.manifest.lock().unwrap();
        let keys: Vec<String> = guard
            .entries
            .iter()
            .filter(|(_, meta)| meta.scope_id == scope)
            .map(|(k, _)| k.clone())
            .collect();
        if keys.is_empty() {
            return;
        }
        for key in keys {
            guard.entries.remove(&key);
            let _ = fs::remove_file(self.doc_path(&key));
        }
        let _ = save_manifest(&self.manifest_path, &guard);
    }

    /// Evicts entries untouched for > 30 days and enforces the soft LRU budget.
    pub fn evict_stale(&self) {
        let now = now_millis();
        let mut guard = self.manifest.lock().unwrap();
        let expired: Vec<String> = guard
            .entries
            .iter()
            .filter(|(_, m)| now.saturating_sub(m.last_accessed_ms) > STALE_TTL_MS)
            .map(|(k, _)| k.clone())
            .collect();
        let mut changed = false;
        for key in expired {
            guard.entries.remove(&key);
            let _ = fs::remove_file(self.doc_path(&key));
            changed = true;
        }
        if self.trim_budget_locked(&mut guard) {
            changed = true;
        }
        if changed {
            let _ = save_manifest(&self.manifest_path, &guard);
        }
    }

    fn trim_budget_locked(&self, manifest: &mut IndexManifest) -> bool {
        let mut total: u64 = manifest.entries.values().map(|e| e.compressed_bytes).sum();
        if total <= SOFT_BUDGET_BYTES {
            return false;
        }
        let mut by_lru: Vec<(String, u64, u64)> = manifest
            .entries
            .iter()
            .map(|(k, m)| (k.clone(), m.last_accessed_ms, m.compressed_bytes))
            .collect();
        by_lru.sort_by_key(|&(_, ts, _)| ts);
        let mut removed_any = false;
        for (key, _, bytes) in by_lru {
            if total <= SOFT_BUDGET_BYTES {
                break;
            }
            manifest.entries.remove(&key);
            let _ = fs::remove_file(self.doc_path(&key));
            total = total.saturating_sub(bytes);
            removed_any = true;
        }
        removed_any
    }

    pub fn stats(&self) -> SearchIndexStats {
        let guard = self.manifest.lock().unwrap();
        let doc_count = guard.entries.len();
        let manifest_size = fs::metadata(&self.manifest_path).map_or(0, |m| m.len());
        let data_bytes: u64 = guard.entries.values().map(|e| e.compressed_bytes).sum();
        SearchIndexStats {
            bytes: data_bytes + if doc_count > 0 { manifest_size } else { 0 },
            doc_count,
        }
    }

    /// Removes the entire search index and returns freed bytes (Settings → Storage).
    pub fn clear(&self) -> u64 {
        let before = self.stats().bytes;
        let mut guard = self.manifest.lock().unwrap();
        guard.entries.clear();
        if let Ok(entries) = fs::read_dir(&self.docs_dir) {
            for entry in entries.flatten() {
                let _ = fs::remove_file(entry.path());
            }
        }
        let _ = fs::remove_file(&self.manifest_path);
        before
    }
}

fn load_manifest(path: &Path) -> IndexManifest {
    let Ok(bytes) = fs::read(path) else {
        return IndexManifest::default();
    };
    match serde_json::from_slice::<IndexManifest>(&bytes) {
        Ok(m) if m.version == INDEX_VERSION => IndexManifest {
            ai_readable: false,
            ..m
        },
        _ => IndexManifest::default(),
    }
}

fn save_manifest(path: &Path, manifest: &IndexManifest) -> std::io::Result<()> {
    let json = serde_json::to_vec(manifest).map_err(std::io::Error::other)?;
    write_atomic(path, &json)
}

fn write_atomic(dest: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = dest.with_extension("tmp");
    fs::write(&tmp, bytes)?;
    if let Err(err) = fs::rename(&tmp, dest) {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    Ok(())
}
