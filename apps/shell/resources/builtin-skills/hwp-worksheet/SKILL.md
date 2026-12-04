---
name: hwp-worksheet
description: 'Write a formative quiz (형성평가지), a worksheet (학습지) or a short quiz sheet in a Hangul document: settle the learning goals and the kinds of questions, write each question for one goal with wrong choices that show a misunderstanding, lay out the name line, the goals, choices on tab stops, ruled answer lines and answer boxes on A4, and put the answers with the reason each wrong choice is wrong on a page of their own.'
metadata:
  ieum-editors: hwp
---

# Writing a formative quiz or a worksheet

For a sheet that checks or practises what a class has just learned: a formative quiz (형성평가), a worksheet (학습지), an exit ticket, a vocabulary or unit quiz. It is not a test that counts for a grade: that has its own form and skill (`hwp-exam-paper`), and the sheet gets that form (B4, the approval box, the head table of the education office) only when the user asks for it.

The tool names below are those of the Hangul editor's AI panel.

## 1. Settle the sheet first

Take these from the request and the attachments (a textbook page, the teacher's notes, an earlier sheet). Ask only for what is missing and matters, in one `ask_questions` card with ready answers; otherwise use the default and say so in your reply.

| Decide | Default |
| --- | --- |
| Subject, grade and the lesson or unit | from the request; ask when it is not there |
| Learning goals | one to three, from the material, each one sentence a student can read (`분수의 덧셈을 할 수 있다.`) |
| Achievement standard code | only when the user or the material gives it (`[6수01-05]`); never make one up |
| Number and kinds of questions | five to ten, mostly choice and short answer, with one written answer |
| Time | 10 to 15 minutes for a formative quiz |
| Points | none: a formative quiz checks, it does not grade. Add `[2점]` at the end of each question only when asked |
| Answers | on a page of their own at the end, with a reason for each answer |
| Paper | A4, portrait, one column |
| Self-check | a short table at the end when the sheet is a worksheet; leave it out for a quiz unless asked |

## 2. Write the questions

- **One goal, two or three questions.** Each question checks one goal; every goal has at least two questions, from recalling to using it. Order them from easy to harder.
- **A plain stem.** One question per stem, positive where it can be. When it asks for the wrong one, underline or bold the words `옳지 않은` and put them in the stem, not in the choices. No double negatives.
- **Choices.** Four or five, one of them right and the others wrong for a reason a student might really have: each wrong choice is a misunderstanding of the goal (a sign mixed up, a step left out, a rule used where it does not hold), not a joke or an obvious mismatch. Keep the choices about the same length and in the same form; put numbers in order from small to large. Avoid `모두 고르시오` and `정답 없음` unless the user asks.
- **Short answer and blanks.** The answer is one word, one number or one phrase. A blank in a sentence is `(   ㉠   )`, and the blanks of one question are ㉠, ㉡, ㉢ in order.
- **Written answer.** Say what the answer must contain (`까닭을 두 가지 쓰시오.`) and give it a box as high as the answer needs.
- **Your own words.** Write each question yourself from the goals and the user's material. Do not copy a question from a textbook, a past exam or a published workbook; when the user gives a question of their own, use it as it is.
- **Solve every question** yourself before you write the answers, and check that a choice question has exactly one right choice.

Kinds and how they are written:

| Kind | In the text |
| --- | --- |
| 선택형 (choice) | `1. 다음 중 … 것은?` then the choices `①` to `⑤`, on tab stops (section 3) |
| O·X | `2. 설명이 맞으면 O, 틀리면 X 표 하시오.` then one statement per line, numbered `(1)`, `(2)`, each ending with `(    )` |
| 단답형 (short answer) | the question, then a line `답:` with a tab and a ruled line to the edge (section 3) |
| 빈칸 채우기 (fill in) | the sentence with `(   ㉠   )`, then a line `㉠:` with a ruled line, one per blank |
| 연결하기 (match) | a table of two columns, the items left and the matches right in mixed order, with a narrow empty column between them for the lines |
| 순서 배열 (order) | the steps as `(가)`, `(나)`, `(다)` in mixed order, then `답: (   ) → (   ) → (   )` |
| 서술형 (written) | the question, then an answer box (section 3) |

Formulas are equations (`insert_equations`): write `[[1]]`, `[[2]]` in the text where each one goes.

## 3. Build it in this order

1. **Page.** A4 portrait. Leave the page setup as it is unless the document is not A4; then `set_page_setup` with paper "A4" and margins of 20 mm at the sides and 15 mm at the top and bottom.
2. **All the text.** `insert_paragraphs` with where "end": the title (`3. 분수의 덧셈 형성평가` or `○○ 학습지`), a line `학습 목표`, the goals as lines starting with `•`, then every question with its choices and answer lines, then a line `- 끝 -` for a quiz. Separate choices that share a line with a tab character (`\t` in the text you pass), never with spaces. A ruled answer line is a paragraph whose text is `답:` and a tab (`답:\t`), or `㉠:\t` for a blank; the tab stop of its style draws the line to the edge.
3. **The look, in one call.** `style_paragraphs`:
   - 바탕글: a serif face (함초롬바탕, or the text face the editor's instructions name) of 11 pt, line_spacing 160;
   - 제목: 16 pt, bold, align center, space_after 6; applied with find on the title;
   - 목표: margin_left 8, margin_right 8, a border with sides box and a pale background; applied with starts_with `•` and with find `학습 목표` (neighbours with the same border make one box);
   - 문항: margin_left 0, indent "mark", space_before 12, keep_with_next; applied with numbered "1.";
   - 선지: margin_left 16.5, space_before 3, and the tab stops of its layout below; applied with numbered "①", and one more style for each other layout you use, applied with find on the first line of those choices;
   - 소문항: margin_left 16.5, indent "mark", space_before 3; applied with numbered "(1)";
   - 답 줄: margin_left 16.5, space_before 6, tabs `[{ "leader": "line" }]`; applied with starts_with `답:`, and with starts_with `㉠`, `㉡`, `㉢` for the blanks;
   - 끝 표시: align center, space_before 16; applied with find `- 끝 -`.
4. **The name line**, under the title: `insert_table` with where "after" the title, look "grid", size 10, align "center" and one row `과목`, the subject, `단원`, the unit, `학년 반 번호`, "", `이름`, "". Make the empty cells wide enough to write in (column_widths).
5. **Answer boxes** for written answers: `insert_table` with where "after" the question line and rows `[[""]]`, then `format_cells` with row_height_mm of about 8 for each line the answer needs (24 for three lines).
6. **Equations** with `insert_equations`, in one call.
7. **Other tables**: a matching question's two columns, and the self-check, with `insert_table` after their question line. The self-check has a row per goal and the columns `학습 목표`, `잘함`, `보통`, `노력 필요`, with `□` in the last three.
8. **The answers.** `insert_break` with kind "page" after `- 끝 -` (or after the last question), a line `정답 및 해설`, and a table with the columns `번호`, `정답`, `해설`: the right answer and why, and for a choice question what misunderstanding leads to each wrong choice that students are likely to pick. A teacher who hands out the student pages only prints the pages before it; say so in your reply.
9. **Pages.** `read_page_layout`. A formative quiz fits one page and its answers one more; a worksheet may take two. When a question is cut at the foot of a page, start it on the next one with `insert_break`. `set_page_number` when the student part runs over one page.

### Choices on tab stops

The text of an A4 page with 20 mm margins is 170 mm wide. Count the characters of the longest choice, its mark and space included:

| Longest choice | Layout | Tab stops (at_mm) |
| --- | --- | --- |
| up to 7 | five on one line | 46, 76, 106, 136 |
| up to 12 | three on the first line, two on the second | 66, 116 |
| up to 22 | two on a line | 91 |
| longer | one on a line | none |

The stops are measured from the left edge of the text, so each choice of a layout starts at the same place in every question.

## 4. Check before you answer (required)

Read the document once with `read_document` and go through this list. Fix what fails, then answer.

- Every goal has at least two questions, and each question checks one goal.
- The numbers run on without a gap or a repeat; the blanks run ㉠, ㉡, ㉢ in each question.
- Each choice question has exactly one right choice, and its wrong choices are plausible misunderstandings.
- No answer shows on the student pages; the answer page gives an answer and a reason for every question, and they agree with your own solution.
- Every answer line draws to the edge of the text by its tab stop, and `read_page_layout` names no line set in with typed spaces or underscores.
- No achievement standard code appears that the user or the material did not give.
- The student part fits the pages planned for it.

In your reply say in a few lines what you wrote (goals, number and kinds of questions, pages), what you assumed, that the answer page is the last page, and which questions came from the user as they were.
