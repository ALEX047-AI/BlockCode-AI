/**
 * Многострочное текстовое поле (в ядре Blockly 13 его нет — FieldMultilineInput вынесен в плагин,
 * который не установлен). Рисует строки отдельными <text>, редактируется в диалоге React (хук
 * `setMultilineEditor`); у read-only код-блока EDITABLE = false — поле сериализуется, но не правится.
 */
import * as Blockly from 'blockly/core';

export type MultilineEditor = (opts: { value: string; title: string; onSave: (v: string) => void }) => void;

let editor: MultilineEditor | null = null;

/** Студия регистрирует диалог правки многострочного текста. */
export function setMultilineEditor(fn: MultilineEditor | null): void {
  editor = fn;
}

const MAX_LINES = 40;
const MAX_CHARS = 120;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Field<string> несовместим с Field<unknown> в типах appendField
export class FieldMultiline extends Blockly.Field<any> {
  override SERIALIZABLE = true;
  private lineEls: SVGTextElement[] = [];

  constructor(value?: string, editable = true, private readonly titleText = '') {
    super(value ?? '');
    this.EDITABLE = editable;
  }

  static override fromJson(options: Blockly.FieldConfig & { text?: string; editable?: boolean }): FieldMultiline {
    return new FieldMultiline(options.text ?? '', options.editable !== false);
  }

  protected override doClassValidation_(newValue?: unknown): string | null {
    if (newValue === null || newValue === undefined) return null;
    return String(newValue);
  }

  protected override initView(): void {
    if (this.EDITABLE) this.createBorderRect_();
  }

  protected override render_(): void {
    const group = this.fieldGroup_;
    const constants = this.getConstants();
    if (!group || !constants) return;
    for (const el of this.lineEls) el.remove();
    this.lineEls = [];
    let lines = String(this.getValue() ?? '').split('\n');
    if (lines.length > MAX_LINES) lines = [...lines.slice(0, MAX_LINES - 1), `… (+${lines.length - MAX_LINES + 1})`];
    const pad = constants.FIELD_BORDER_RECT_X_PADDING;
    const lineH = constants.FIELD_TEXT_HEIGHT + 2;
    let width = 0;
    lines.forEach((ln, i) => {
      const shown = ln.length > MAX_CHARS ? `${ln.slice(0, MAX_CHARS - 1)}…` : ln;
      const t = Blockly.utils.dom.createSvgElement(
        Blockly.utils.Svg.TEXT,
        { class: 'blocklyText bcMultilineText', x: pad, y: i * lineH + constants.FIELD_TEXT_BASELINE + 2 },
        group,
      );
      // Неразрывные пробелы сохраняют отступы кода в SVG.
      t.appendChild(document.createTextNode(shown.replace(/ /g, ' ') || ' '));
      width = Math.max(
        width,
        Blockly.utils.dom.getFastTextWidth(t, constants.FIELD_TEXT_FONTSIZE, constants.FIELD_TEXT_FONTWEIGHT, constants.FIELD_TEXT_FONTFAMILY),
      );
      this.lineEls.push(t);
    });
    this.size_ = new Blockly.utils.Size(width + pad * 2, lines.length * lineH + 4);
    if (this.borderRect_) {
      this.borderRect_.setAttribute('width', String(this.size_.width));
      this.borderRect_.setAttribute('height', String(this.size_.height));
    }
  }

  protected override showEditor_(): void {
    if (!editor || !this.EDITABLE) return;
    editor({ value: String(this.getValue() ?? ''), title: this.titleText, onSave: (v) => this.setValue(v) });
  }

  override getText(): string {
    return String(this.getValue() ?? '');
  }
}

let registered = false;
export function registerFields(): void {
  if (registered) return;
  registered = true;
  Blockly.fieldRegistry.register('field_bc_multiline', FieldMultiline);
}
