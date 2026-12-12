const { Plugin, PluginSettingTab, Setting, Notice, moment } = require("obsidian");

const DEFAULTS = { includeImages: true };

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
        links.push(this.app.fileManager.generateMarkdownLink(file, sourcePath));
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
