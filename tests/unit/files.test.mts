import test from "node:test";
import assert from "node:assert/strict";
import { validFilePath, mimeOf, fileLabel } from "../../src/lib/ai/files.ts";
import { toGeminiContents } from "../../src/lib/ai/gemini.ts";

const U = "b19b84ac-20b8-4e6a-943b-811dbc2ab4d3";
test("only PDFs and pictures inside your own folder are accepted", () => {
  assert.ok(validFilePath(`${U}/1700000000-notes.pdf`, U));
  assert.ok(!validFilePath(`11111111-2222-3333-4444-555555555555/1-a.pdf`, U));   // someone else's folder
  assert.ok(!validFilePath(`${U}/../x.pdf`, U));
  assert.ok(!validFilePath(`${U}/sub/x.pdf`, U));
  assert.ok(!validFilePath(`${U}/a.exe`, U));
  assert.ok(validFilePath(`${U}/1-shot.png`, U));
  assert.ok(validFilePath(`${U}/1-photo.jpg`, U));
  assert.ok(!validFilePath(`${U}/a.gif`, U));
  assert.ok(!validFilePath(`${U}/a.mp4`, U));   // video is not switched on
  assert.ok(!validFilePath(42, U));
});
test("labels and types", () => {
  assert.equal(mimeOf(`${U}/1-a.pdf`), "application/pdf");
  assert.equal(mimeOf(`${U}/1-a.jpg`), "image/jpeg");
  assert.equal(mimeOf(`${U}/1-a.png`), "image/png");
  assert.equal(fileLabel(`${U}/1700000000-notes.pdf`), "notes.pdf");
});
test("a file is sent to Gemini before the words, and only on that message", () => {
  const c = toGeminiContents([{ role: "user", text: "old" }, { role: "user", text: "what is this?", files: [{ mime: "application/pdf", data: "QUJD", name: "a.pdf" }] }]);
  assert.deepEqual(c[0].parts, [{ text: "old" }]);
  assert.deepEqual(c[1].parts, [{ inlineData: { mimeType: "application/pdf", data: "QUJD" } }, { text: "what is this?" }]);
});
