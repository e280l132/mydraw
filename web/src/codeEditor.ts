// CodeMirror 6 for the diagram-as-code pane (web/src/CodePane.tsx), loaded on first use (its own chunk).
// Line numbers, YAML highlighting, undo inside the editor, search; plus two line marks the pane drives:
// the selected node's line and the line of a parse error.
import { basicSetup, EditorView } from "codemirror";
import { yaml } from "@codemirror/lang-yaml";
import { Compartment, EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet } from "@codemirror/view";

export interface CodeEditor {
  view: EditorView;
  /** Replace the text (not reported to onChange). */
  setText(text: string): void;
  text(): string;
  setLanguage(lang: "yaml" | "mermaid"): void;
  /** 1-based line numbers to mark (null = none). */
  mark(selected: number | null, error: number | null): void;
  caretLine(): number;
  destroy(): void;
}

const setMarks = StateEffect.define<{ selected: number | null; error: number | null }>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue;
      const out = [];
      const doc = tr.state.doc;
      const line = (n: number | null, cls: string) => (n && n >= 1 && n <= doc.lines ? [Decoration.line({ class: cls }).range(doc.line(n).from)] : []);
      out.push(...line(e.value.selected, "md-cm-sel"), ...line(e.value.error, "md-cm-err"));
      deco = Decoration.set(out.sort((a, b) => a.from - b.from));
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

export function createCodeEditor(parent: HTMLElement, opts: { text: string; lang: "yaml" | "mermaid"; placeholder?: string; onChange(text: string): void; onCaret(): void }): CodeEditor {
  const language = new Compartment();
  const langOf = (l: "yaml" | "mermaid"): Extension => (l === "yaml" ? yaml() : []);
  let silent = false;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: opts.text,
      extensions: [
        basicSetup,
        language.of(langOf(opts.lang)),
        marks,
        EditorState.tabSize.of(2),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !silent) opts.onChange(u.state.doc.toString());
          if (u.selectionSet && !silent) opts.onCaret();
        }),
        EditorView.theme({ "&": { height: "100%" }, ".cm-scroller": { fontFamily: '"IBM Plex Mono", ui-monospace, Menlo, monospace', fontSize: "12px" } }),
      ],
    }),
  });
  // Tests read the text through the DOM.
  (parent as HTMLElement & { cmView?: EditorView }).cmView = view;
  return {
    view,
    setText(text) {
      if (text === view.state.doc.toString()) return;
      silent = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
      silent = false;
    },
    text: () => view.state.doc.toString(),
    setLanguage: (l) => view.dispatch({ effects: language.reconfigure(langOf(l)) }),
    mark: (selected, error) => view.dispatch({ effects: setMarks.of({ selected, error }) }),
    caretLine: () => view.state.doc.lineAt(view.state.selection.main.head).number,
    destroy: () => view.destroy(),
  };
}
