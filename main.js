const { Plugin, PluginSettingTab, Setting, Notice, moment } = require("obsidian");

const DEFAULTS = { includeImages: true, addAlias: true };

module.exports = class AttachNoEmbed extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.addSettingTab(new Tab(this.app, this));

    this.registerEvent(
      this.app.workspace.on("editor-paste", (evt, editor, info) => {
        const dt = evt.clipboardData;
        if (!dt || evt.defaultPrevented) return;
        const files = Array.from(dt.files || []);
        // Cópia de Excel/Word etc. traz imagem + texto: deixa o Obsidian tratar.
        if (files.length && dt.getData("text/plain")) return;
        this.handle(evt, files, editor, info, true);
      })
    );

    this.registerEvent(
      this.app.workspace.on("editor-drop", (evt, editor, info) => {
        if (evt.defaultPrevented) return;
        const files = Array.from((evt.dataTransfer && evt.dataTransfer.files) || []);
        this.handle(evt, files, editor, info, false);
      })
    );

    // "Inserir anexo" (comando/barra do celular) não passa por paste/drop:
    // o Obsidian cria o arquivo e depois insere ![[...]]. Capturamos a criação
    // e removemos o "!" do embed recém-inserido.
    this.pending = [];
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          if (!file.extension || file.extension === "md") return;
          if (!this.settings.includeImages && this.isImage(file.name)) return;
          const now = Date.now();
          this.pending = this.pending.filter((p) => p.until > now);
          this.pending.push({ file, until: now + 8000 });
          // Rede de segurança caso o editor-change chegue antes/depois.
          [150, 600, 1500].forEach((ms) =>
            window.setTimeout(() => this.fixCursorArea(), ms)
          );
        })
      );
      this.registerEvent(
        this.app.workspace.on("editor-change", () => this.fixCursorArea())
      );
    });
  }

  fixCursorArea() {
    const now = Date.now();
    this.pending = this.pending.filter((p) => p.until > now);
    if (!this.pending.length) return;
    const view = this.app.workspace.getActiveViewOfType(require("obsidian").MarkdownView);
    const editor = view && view.editor;
    if (!editor) return;

    const cur = editor.getCursor();
    const re = /!(\[\[[^\]]*\]\]|\[[^\]]*\]\([^)]*\))/g;
    for (let ln = Math.max(0, cur.line - 1); ln <= Math.min(editor.lastLine(), cur.line + 1); ln++) {
      const text = editor.getLine(ln);
      let m;
      const hits = [];
      while ((m = re.exec(text))) {
        const body = m[1];
        const idx = this.pending.findIndex(
          (p) =>
            body.includes(p.file.name) ||
            body.includes(encodeURI(p.file.name)) ||
            body.includes(p.file.path) ||
            body.includes(encodeURI(p.file.path))
        );
        if (idx < 0) continue;
        const alias = this.settings.addAlias ? this.pending[idx].file.basename : null;
        let out = body;
        if (alias) {
          if (body.startsWith("[[")) {
            if (!body.includes("|")) out = body.slice(0, -2) + "|" + alias + "]]";
          } else if (body.startsWith("[]")) {
            out = "[" + alias + "]" + body.slice(2);
          }
        }
        hits.push({ col: m.index, len: m[0].length, out });
        this.pending.splice(idx, 1);
      }
      // de trás para frente para não deslocar as posições
      for (const h of hits.reverse()) {
        editor.replaceRange(h.out, { line: ln, ch: h.col }, { line: ln, ch: h.col + h.len });
      }
    }
  }

  isImage(name) {
    return /\.(png|jpe?g|gif|bmp|svg|webp|avif|heic)$/i.test(name);
  }

  async handle(evt, files, editor, info, pasted) {
    files = files.filter((f) => this.settings.includeImages || !this.isImage(f.name));
    if (!files.length) return;
    evt.preventDefault();

    const sourcePath = (info && info.file && info.file.path) || "";
    const links = [];
    try {
      for (const f of files) {
        let name = f.name;
        if (pasted && /^image\.\w+$/i.test(name)) {
          const ext = name.split(".").pop();
          name = `Pasted image ${moment().format("YYYYMMDDHHmmss")}.${ext}`;
        }
        const path = await this.app.fileManager.getAvailablePathForAttachment(name, sourcePath);
        const file = await this.app.vault.createBinary(path, await f.arrayBuffer());
        // generateMarkdownLink respeita suas opções de link (wikilink/markdown, caminho relativo)
        // e nunca adiciona o "!".
        links.push(
          this.app.fileManager.generateMarkdownLink(
            file,
            sourcePath,
            undefined,
            this.settings.addAlias ? file.basename : undefined
          )
        );
      }
      editor.replaceSelection(links.join("\n"));
    } catch (e) {
      console.error("[attach-no-embed]", e);
      new Notice("Attachments Without Embed: erro ao salvar o anexo (ver console).");
    }
  }

  saveSettings() {
    return this.saveData(this.settings);
  }
};

class Tab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Adicionar alias sem extensão")
      .setDesc("Insere [[foto 2055.pdf|foto 2055]] em vez de [[foto 2055.pdf]].")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.addAlias).onChange(async (v) => {
          this.plugin.settings.addAlias = v;
          await this.plugin.saveSettings();
        })
      );
    new Setting(this.containerEl)
      .setName("Aplicar também a imagens")
      .setDesc("Desligado: imagens continuam sendo coladas como embed (![[...]]).")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.includeImages).onChange(async (v) => {
          this.plugin.settings.includeImages = v;
          await this.plugin.saveSettings();
        })
      );
  }
}
