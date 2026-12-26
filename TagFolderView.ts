import { WorkspaceLeaf, type App } from "obsidian";
import TagFolderViewComponent from "./TagFolderViewComponent.svelte";
import { VIEW_TYPE_TAGFOLDER, type TREE_TYPE, VIEW_TYPE_TAGFOLDER_LINK } from "./types";
import TagFolderPlugin from "./main";
import { TagFolderViewBase } from "./TagFolderViewBase";
import { mount, unmount } from 'svelte'
import { tr } from "./i18n";

// export interface TagFolderViewState extends ViewState {
// 	treeViewType: TREE_TYPE
// }
export class TagFolderView extends TagFolderViewBase {
	icon = "stacked-levels";
	treeViewType?: TREE_TYPE;

	getIcon(): string {
		return "stacked-levels";
	}

	constructor(leaf: WorkspaceLeaf, plugin: TagFolderPlugin, viewType: TREE_TYPE) {
		super(leaf);
		this.plugin = plugin;
		this.showMenu = this.showMenu.bind(this);
		this.showOrder = this.showOrder.bind(this);
		this.newNote = this.newNote.bind(this);
		this.showLevelSelect = this.showLevelSelect.bind(this);
		this.switchView = this.switchView.bind(this);
		this.treeViewType = viewType;
		// this.setState({ viewType: this.viewType, type: this.getViewType() }, {});
	}

	newNote() {
		const app = this.app as App & {
			commands: { executeCommandById(id: string): boolean };
		};
		app.commands.executeCommandById("file-explorer:new-file");
	}

	getViewType() {
		return this.treeViewType == "tags" ? VIEW_TYPE_TAGFOLDER : VIEW_TYPE_TAGFOLDER_LINK;
	}

	getDisplayText() {
		return this.treeViewType == "tags" ? tr("Tag Folder") : tr("Link Folder");
	}

	async onOpen() {
		this.containerEl.empty();
		const app = mount(TagFolderViewComponent,
			{
				target: this.containerEl,
				props: {
					openFile: this.plugin.focusFile.bind(this.plugin),
					hoverPreview: (a: MouseEvent, b: string) => this.plugin.hoverPreview(a, b),
					vaultName: this.app.vault.getName(),
					showMenu: this.showMenu.bind(this),
					showLevelSelect: this.showLevelSelect.bind(this),
					showOrder: this.showOrder.bind(this),
					showTagOrder: this.showTagOrder.bind(this),
					showItemOrder: this.showItemOrder.bind(this),
					newNote: this.newNote.bind(this),
					openScrollView: this.plugin.openScrollView.bind(this.plugin),
					isViewSwitchable: this.plugin.settings.useMultiPaneList,
					actionPlacement: this.actionPlacement,
					switchView: this.switchView.bind(this),
					viewType: this.treeViewType,
					saveSettings: this.saveSettings.bind(this),
				},
			});
		this.component = app
		return await Promise.resolve();
	}

	async onClose() {
		await unmount(this.component);
		this.component = undefined!;
		return await Promise.resolve();
	}

}
