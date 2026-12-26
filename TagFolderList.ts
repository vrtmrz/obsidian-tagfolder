import { Menu, type ViewStateResult, WorkspaceLeaf } from "obsidian";
import TagFolderViewComponent from "./TagFolderViewComponent.svelte";
import {
	type TagFolderListState,
	VIEW_TYPE_TAGFOLDER_LIST
} from "./types";
import TagFolderPlugin from "./main";
import { TagFolderViewBase } from "./TagFolderViewBase";
import { mount, unmount } from "svelte";
import { writable } from "svelte/store";
import { tr } from "./i18n";

export class TagFolderList extends TagFolderViewBase {

	plugin: TagFolderPlugin;
	icon = "stacked-levels";
	title: string = "";

	onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		menu.addItem(item => {
			item.setIcon("pin")
				.setTitle(tr("Pin"))
				.onClick(() => {
					this.leaf.togglePinned();
				})
		})
	}

	getIcon(): string {
		return "stacked-levels";
	}

	state: TagFolderListState = { tags: [], title: "" };

	async setState(state: TagFolderListState, result: ViewStateResult): Promise<void> {
		this.state = { ...this.state, ...state };
		this.title = state.tags.join(",");
		this.stateStore.set(this.state);
		result = {
			history: false
		};
		return await Promise.resolve();
	}
	stateStore = writable<TagFolderListState>(this.state);

	getState() {
		return this.state;
	}

	constructor(leaf: WorkspaceLeaf, plugin: TagFolderPlugin) {
		super(leaf);
		this.plugin = plugin;

		this.showMenu = this.showMenu.bind(this);
		this.showOrder = this.showOrder.bind(this);
		this.newNote = this.newNote.bind(this);
		this.showLevelSelect = this.showLevelSelect.bind(this);
		this.switchView = this.switchView.bind(this);
	}

	async newNote() {
		await this.plugin.createNewNote(this.state.tags);
	}

	getViewType() {
		return VIEW_TYPE_TAGFOLDER_LIST;
	}

	getDisplayText() {
		return tr("Files with {title}", { title: this.state.title });
	}

	async onOpen() {
		this.containerEl.empty();
		this.component = mount(TagFolderViewComponent, {
			target: this.containerEl,
			props: {
				openFile: this.plugin.focusFile.bind(this.plugin),
				hoverPreview: this.plugin.hoverPreview.bind(this.plugin),
				title: "",
				showMenu: this.showMenu.bind(this),
				showLevelSelect: this.showLevelSelect.bind(this),
				showOrder: this.showOrder.bind(this),
				newNote: this.newNote.bind(this),
				openScrollView: this.plugin.openScrollView.bind(this.plugin),
				isViewSwitchable: this.plugin.settings.useMultiPaneList,
				actionPlacement: this.actionPlacement,
				switchView: this.switchView.bind(this),
				saveSettings: this.saveSettings.bind(this),
				stateStore: this.stateStore,
			},
		});
		return await Promise.resolve();
	}

	async onClose() {
		if (this.component) {
			await unmount(this.component);
			this.component = undefined!;
		}
		return await Promise.resolve();
	}

}
