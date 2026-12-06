/**
 * Above this length, Markdown view mode renders as plain text (`<pre>`) instead of building
 * tens of thousands of formatted DOM nodes synchronously on mobile WebView.
 */
export const LARGE_MARKDOWN_PREVIEW_CHARS = 256 * 1024
