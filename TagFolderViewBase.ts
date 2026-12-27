import { ItemView, Menu, Notice, Platform, requireApiVersion, type App } from "obsidian";
import TagFolderPlugin from "./main";
import type TagFolderViewComponent from "./TagFolderViewComponent.svelte";
import {
	OrderDirection,
	OrderKeyItem,
	OrderKeyTag,
	VIEW_TYPE_TAGFOLDER,
	VIEW_TYPE_TAGFOLDER_LINK,
	VIEW_TYPE_TAGFOLDER_LIST,
	type TagFolderSettings,
	type ViewItem
} from "./types";
import { maxDepth, selectedTags } from "./store";
import { ancestorToLongestTag, ancestorToTags, isSpecialTag, renderSpecialTag, joinPartialPath, removeIntermediatePath, trimTrailingSlash } from "./util";
import { askString } from "dialog";
import { tr } from "./i18n";

function toggleObjectProp(obj: { [key: string]: unknown }, propName: string, value: string | false) {
	if (value === false) {
		const newTagInfoEntries = Object.entries(obj || {}).filter(([key]) => key != propName);
		if (newTagInfoEntries.length == 0) {
			return {};
		} else {
			return Object.fromEntries(newTagInfoEntries);
		}
	} else {
		return { ...(obj ?? {}), [propName]: value };
	}
}

type TagWranglerPlugin = {
	rename: (tagName: string, toName?: string) => void | Promise<void>;
};

type NativeContextMenuEvent = {
	nativeEvent: { locationX: number; locationY: number };
	preventDefault(): void;
};

type AppWithCommunityPlugins = App & {
	plugins?: {
		plugins?: Record<string, unknown>;
	};
};

function getTagWranglerPlugin(app: App): TagWranglerPlugin | undefined {
	const plugin = (app as AppWithCommunityPlugins).plugins?.plugins?.["tag-wrangler"];
	if (!plugin || typeof (plugin as TagWranglerPlugin).rename != "function") {
		return undefined;
	}
	return plugin as TagWranglerPlugin;
}

function getRenameTargetTag(expandedTagsAll: string[]) {
	const tagPath = trimTrailingSlash(expandedTagsAll[expandedTagsAll.length - 1] ?? "");
	const tagParts = tagPath.split("/").filter((part) => part.trim() != "");
	if (tagParts.length == 0 || tagParts.some((part) => isSpecialTag(part))) {
		return undefined;
	}
	return tagParts.join("/");
}

export abstract class TagFolderViewBase extends ItemView {
	component!: ReturnType<typeof TagFolderViewComponent>;
	plugin!: TagFolderPlugin;
	navigation = false;

	/**
	 * On mobile 1.16+, the sidebar switcher covers the custom toolbar,
	 * so actions move to the pane menu. Elsewhere they stay in the toolbar.
	 */
	protected get actionPlacement(): "toolbar" | "pane-menu" {
		return Platform.isMobile && requireApiVersion("1.16.0") ? "pane-menu" : "toolbar";
	}
	async saveSettings(settings: TagFolderSettings) {
		this.plugin.settings = { ...this.plugin.settings, ...settings };
		await this.plugin.saveSettings();
		this.plugin.updateFileCaches();
	}

	/**
	 * Adds the view actions to the pane menu in pane-menu mode.
	 * In toolbar mode, no actions are added here.
	 */
	onPaneMenu(menu: Menu, source: string): void {
		super.onPaneMenu(menu, source);
		if (this.actionPlacement != "pane-menu") {
			return;
		}
		const addPaneMenuItems = this.component?.addPaneMenuItems as ((menu: Menu) => void) | undefined;
		addPaneMenuItems?.(menu);
	}

	/**
	 * Returns the document and viewport for the view container, or
	 * undefined when either is unavailable.
	 */
	private getOwnerViewport(): { doc: Document; viewport: Window } | undefined {
		const containerEl = this.containerEl;
		const doc = containerEl?.ownerDocument;
		const viewport = doc?.defaultView;
		if (!containerEl || !doc || !viewport) {
			return undefined;
		}
		return { doc, viewport };
	}

	/**
	 * Returns the bottom-centre placement in the sidebar document
	 * for pane-menu mode, one CSS pixel above the visible bottom
	 * edge and clamped to the visible top. Returns undefined when
	 * the visible portion is empty or any measurement is not
	 * finite, so callers can use their fallback.
	 */
	private getMobileMenuPlacement(): { position: { x: number; y: number }; doc: Document } | undefined {
		const owner = this.getOwnerViewport();
		if (!owner) {
			return undefined;
		}
		const rect = this.containerEl.getBoundingClientRect();
		const viewportWidth = owner.viewport.innerWidth;
		const viewportHeight = owner.viewport.innerHeight;
		if (![rect.left, rect.top, rect.right, rect.bottom, viewportWidth, viewportHeight].every(Number.isFinite)) {
			return undefined;
		}
		const left = Math.max(rect.left, 0);
		const top = Math.max(rect.top, 0);
		const right = Math.min(rect.right, viewportWidth);
		const bottom = Math.min(rect.bottom, viewportHeight);
		if (right <= left || bottom <= top) {
			return undefined;
		}
		return { position: { x: (left + right) / 2, y: Math.max(top, bottom - 1) }, doc: owner.doc };
	}

	/**
	 * Returns the viewport centre and its document for the view, or
	 * undefined when the viewport size is unavailable or unusable.
	 */
	private getViewportCentrePlacement(): { position: { x: number; y: number }; doc: Document } | undefined {
		const owner = this.getOwnerViewport();
		if (!owner) {
			return undefined;
		}
		const viewportWidth = owner.viewport.innerWidth;
		const viewportHeight = owner.viewport.innerHeight;
		if (![viewportWidth, viewportHeight].every(Number.isFinite) || viewportWidth <= 0 || viewportHeight <= 0) {
			return undefined;
		}
		return { position: { x: viewportWidth / 2, y: viewportHeight / 2 }, doc: owner.doc };
	}

	/**
	 * Shows a view action menu.
	 *
	 * In pane-menu mode (mobile 1.16+), the menu is placed at the
	 * bottom-centre of the visible view because native selection
	 * events can report zero coordinates. If those pane bounds are
	 * unavailable, mouse handling continues as on desktop, with a
	 * primary menu shown at the mouse event and a submenu reusing
	 * the original click coordinates. For other events, the viewport
	 * centre is used, or the origin when it is unavailable.
	 */
	private showViewActionMenu(menu: Menu, evt: MouseEvent | KeyboardEvent, kind: "primary" | "submenu") {
		if (this.actionPlacement == "pane-menu") {
			const placement = this.getMobileMenuPlacement();
			if (placement) {
				menu.showAtPosition(placement.position, placement.doc);
				return;
			}
		}
		if (evt instanceof MouseEvent) {
			if (kind == "submenu") {
				menu.showAtPosition({ x: evt.x, y: evt.y });
			} else {
				menu.showAtMouseEvent(evt);
			}
			return;
		}
		const centre = this.getViewportCentrePlacement();
		if (centre) {
			menu.showAtPosition(centre.position, centre.doc);
		} else {
			menu.showAtPosition({ x: 0, y: 0 });
		}
	}

	/**
	 * Adds sort choices for `field` to a menu, marking the current
	 * setting. The plugin is captured when the menu is built, so
	 * each choice handler needs neither `this` nor an async callback.
	 */
	private addSortOrderItems<K extends "sortTypeTag" | "sortType">(
		targetMenu: Menu,
		field: K,
		labels: Record<string, string>,
	) {
		const plugin = this.plugin;
		const currentSetting = plugin.settings[field];
		for (const key in labels) {
			for (const direction in OrderDirection) {
				const value = `${key}_${direction}` as TagFolderSettings[K];
				targetMenu.addItem((item) => {
					item.setTitle(`${tr(labels[key])} ${tr(OrderDirection[direction])}`);
					item.onClick(() => {
						try {
							plugin.settings[field] = value;
							void plugin.saveSettings().catch(() => {
								new Notice(tr("Failed to save settings."));
							});
						} catch {
							new Notice(tr("Failed to save settings."));
						}
					});
					if (value == currentSetting) {
						item.setIcon("checkmark");
					}
					return item;
				});
			}
		}
	}

	/** Opens the tag sort choices directly, for the mobile pane menu. */
	showTagOrder(evt: MouseEvent | KeyboardEvent) {
		const menu = new Menu();
		this.addSortOrderItems(menu, "sortTypeTag", OrderKeyTag);
		this.showViewActionMenu(menu, evt, "primary");
	}

	/** Opens the item sort choices directly, for the mobile pane menu. */
	showItemOrder(evt: MouseEvent | KeyboardEvent) {
		const menu = new Menu();
		this.addSortOrderItems(menu, "sortType", OrderKeyItem);
		this.showViewActionMenu(menu, evt, "primary");
	}

	/**
	 * Opens the sort menu for the current view. Tree views nest
	 * tag and item choices under separate items, while list views
	 * show the item choices directly.
	 */
	showOrder(evt: MouseEvent | KeyboardEvent) {
		const menu = new Menu();

		const isListView = this.getViewType() == VIEW_TYPE_TAGFOLDER_LIST;
		if (!isListView) menu.addItem((item) => {
			item.setTitle(tr("Tags"))
				.setIcon("hashtag")
				.onClick(() => {
					const menu2 = new Menu();
					this.addSortOrderItems(menu2, "sortTypeTag", OrderKeyTag);
					this.showViewActionMenu(menu2, evt, "submenu");
				});
			return item;
		});
		if (isListView) {
			this.addSortOrderItems(menu, "sortType", OrderKeyItem);
		} else {
			menu.addItem((item) => {
				item.setTitle(tr("Items"))
					.setIcon("document")
					.onClick(() => {
						const menu2 = new Menu();
						this.addSortOrderItems(menu2, "sortType", OrderKeyItem);
						this.showViewActionMenu(menu2, evt, "submenu");
					});
				return item;
			});
		}
		this.showViewActionMenu(menu, evt, "primary");
	}

	showLevelSelect(evt: MouseEvent | KeyboardEvent) {
		const menu = new Menu();
		const setLevel = async (level: number) => {
			this.plugin.settings.expandLimit = level;
			await this.plugin.saveSettings();
			maxDepth.set(level);
		};
		for (const level of [2, 3, 4, 5]) {
			menu.addItem((item) => {
				item.setTitle(tr("Level {n}", { n: level - 1 })).onClick(() => {
					void setLevel(level);
				});
				if (this.plugin.settings.expandLimit == level)
					item.setIcon("checkmark");
				return item;
			});
		}

		menu.addItem((item) => {
			item.setTitle(tr("No limit"))
				// .setIcon("hashtag")
				.onClick(() => {
					void setLevel(0);
				});
			if (this.plugin.settings.expandLimit == 0)
				item.setIcon("checkmark");

			return item;
		});
		this.showViewActionMenu(menu, evt, "primary");
	}

	abstract getViewType(): string;

	showMenu(evt: MouseEvent | NativeContextMenuEvent, trail: string[], targetTag?: string, targetItems?: ViewItem[]) {

		const isTagTree = this.getViewType() == VIEW_TYPE_TAGFOLDER;
		const menu = new Menu();
		if (isTagTree) {

			const expandedTagsAll = ancestorToLongestTag(ancestorToTags(joinPartialPath(removeIntermediatePath(trail)))).map(e => trimTrailingSlash(e));
			const expandedTags = expandedTagsAll
				.map(e => e.split("/")
					.filter(ee => !isSpecialTag(ee))
					.join("/")).filter(e => e != "")
				.map((e) => "#" + e)
				.join(" ")
				.trim();
			const displayExpandedTags = expandedTagsAll
				.map(e => e.split("/")
					.filter(ee => renderSpecialTag(ee))
					.join("/")).filter(e => e != "")
				.map((e) => "#" + e)
				.join(" ")
				.trim();


			if (navigator && navigator.clipboard) {
				menu.addItem((item) =>
					item
						.setTitle(tr("Copy tags:{tags}", { tags: expandedTags }))
						.setIcon("hashtag")
						.onClick(async () => {
							await navigator.clipboard.writeText(expandedTags);
							new Notice(tr("Copied"));
						})
				);
			}
			menu.addItem((item) =>
				item
					.setTitle(tr(targetTag ? "New note in here" : "New note as like this"))
					.setIcon("create-new")
					.onClick(async () => {
						await this.plugin.createNewNote(trail);
					})
			);
			const renameTargetTag = targetTag ? getRenameTargetTag(expandedTagsAll) : undefined;
			const tagWrangler = renameTargetTag ? getTagWranglerPlugin(this.app) : undefined;
			if (renameTargetTag && tagWrangler) {
				menu.addItem((item) =>
					item
						.setTitle(tr("Rename #{tag}", { tag: renameTargetTag }))
						.setIcon("pencil")
						.onClick(async () => {
							await tagWrangler.rename(renameTargetTag);
						})
				);
			}
			if (targetTag) {
				if (this.plugin.settings.useTagInfo && this.plugin.tagInfo != null) {
					const tag = targetTag;

					if (tag in this.plugin.tagInfo && "key" in this.plugin.tagInfo[tag]) {
						menu.addItem((item) =>
							item.setTitle(tr("Unpin"))
								.setIcon("pin")
								.onClick(async () => {
									this.plugin.tagInfo[tag] = toggleObjectProp(this.plugin.tagInfo[tag], "key", false);
									this.plugin.applyTagInfo();
									await this.plugin.saveTagInfo();
								})
						)

					} else {
						menu.addItem((item) => {
							item.setTitle(tr("Pin"))
								.setIcon("pin")
								.onClick(async () => {
									this.plugin.tagInfo[tag] = toggleObjectProp(this.plugin.tagInfo[tag], "key", "");
									this.plugin.applyTagInfo();
									await this.plugin.saveTagInfo();
								})
						})
					}
					menu.addItem((item) => {
						item.setTitle(tr("Set an alternative label"))
							.setIcon("pencil")
							.onClick(async () => {
								const oldAlt = tag in this.plugin.tagInfo ? (this.plugin.tagInfo[tag].alt ?? "") : "";
								const label = await askString(this.app, "", "", oldAlt);
								if (label === false) return;
								this.plugin.tagInfo[tag] = toggleObjectProp(this.plugin.tagInfo[tag], "alt", label == "" ? false : label);
								this.plugin.applyTagInfo();
								await this.plugin.saveTagInfo();
							})
					});
					menu.addItem((item) => {
						item.setTitle(tr("Change the mark"))
							.setIcon("pencil")
							.onClick(async () => {
								const oldMark = tag in this.plugin.tagInfo ? (this.plugin.tagInfo[tag].mark ?? "") : "";
								const mark = await askString(this.app, "", "", oldMark);
								if (mark === false) return;
								this.plugin.tagInfo[tag] = toggleObjectProp(this.plugin.tagInfo[tag], "mark", mark == "" ? false : mark);
								this.plugin.applyTagInfo();
								await this.plugin.saveTagInfo();
							})
					});
					menu.addItem((item) => {
						item.setTitle(tr("Redirect this tag to ..."))
							.setIcon("pencil")
							.onClick(async () => {
								const oldRedirect = tag in this.plugin.tagInfo ? (this.plugin.tagInfo[tag].redirect ?? "") : "";
								const redirect = await askString(this.app, "", "", oldRedirect);
								if (redirect === false) return;
								this.plugin.tagInfo[tag] = toggleObjectProp(this.plugin.tagInfo[tag], "redirect", redirect == "" ? false : redirect);
								this.plugin.applyTagInfo();
								await this.plugin.saveTagInfo();
							})
					});
					if (targetItems) {
						menu.addItem(item => {
							item.setTitle(tr("Open scroll view"))
								.setIcon("sheets-in-box")
								.onClick(async () => {
									const files = targetItems.map(e => e.path);
									await this.plugin.openScrollView(undefined, displayExpandedTags, expandedTagsAll.join(", "), files);
								})
						})
						menu.addItem(item => {
							item.setTitle(tr("Open list"))
								.setIcon("sheets-in-box")
								.onClick(() => {
									selectedTags.set(
										expandedTagsAll
									);
								})
						})
					}
				}
			}
		}
		if (!targetTag && targetItems && targetItems.length == 1) {
			const path = targetItems[0].path;
			const file = this.app.vault.getAbstractFileByPath(path);
			// Trigger
			this.app.workspace.trigger(
				"file-menu",
				menu,
				file,
				"file-explorer"
			);
			menu.addSeparator();
			menu.addItem((item) =>
				item
					.setTitle(tr("Open in new tab"))
					.setSection("open")
					.setIcon("lucide-file-plus")
					.onClick(async () => {
						await this.app.workspace.openLinkText(path, path, "tab");
					})
			);
			menu.addItem((item) =>
				item
					.setTitle(tr("Open to the right"))
					.setSection("open")
					.setIcon("lucide-separator-vertical")
					.onClick(async () => {
						await this.app.workspace.openLinkText(path, path, "split");
					})
			);
		} else if (!isTagTree && targetTag) {
			const path = targetTag;
			const file = this.app.vault.getAbstractFileByPath(path);
			// Trigger
			this.app.workspace.trigger(
				"file-menu",
				menu,
				file,
				"file-explorer"
			);
			menu.addSeparator();
			menu.addItem((item) =>
				item
					.setTitle(tr("Open in new tab"))
					.setSection("open")
					.setIcon("lucide-file-plus")
					.onClick(async () => {
						await this.app.workspace.openLinkText(path, path, "tab");
					})
			);
			menu.addItem((item) =>
				item
					.setTitle(tr("Open to the right"))
					.setSection("open")
					.setIcon("lucide-separator-vertical")
					.onClick(async () => {
						await this.app.workspace.openLinkText(path, path, "split");
					})
			);
		}
		if ("screenX" in evt) {
			menu.showAtPosition({ x: evt.pageX, y: evt.pageY });
		} else {
			menu.showAtPosition({
				x: evt.nativeEvent.locationX,
				y: evt.nativeEvent.locationY,
			});
		}
		evt.preventDefault();
		// menu.showAtMouseEvent(evt);
	}

	switchView() {
		let viewType = VIEW_TYPE_TAGFOLDER;
		const currentType = this.getViewType();
		if (currentType == VIEW_TYPE_TAGFOLDER) {
			viewType = VIEW_TYPE_TAGFOLDER_LIST;
		} else if (currentType == VIEW_TYPE_TAGFOLDER_LINK) {
			return
		} else if (currentType == VIEW_TYPE_TAGFOLDER_LIST) {
			viewType = VIEW_TYPE_TAGFOLDER;
		}

		const leaves = this.app.workspace.getLeavesOfType(viewType).filter(e => !e.getViewState().pinned && e != this.leaf);
		if (leaves.length) {
			void this.app.workspace.revealLeaf(
				leaves[0]
			);
		}
	}
}
