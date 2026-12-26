import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tick } from "svelte";
import { get } from "svelte/store";
import type { Menu, ViewStateResult, WorkspaceLeaf } from "obsidian";
import { TagFolderView } from "../TagFolderView";
import { TagFolderList } from "../TagFolderList";
import { searchString, tagFolderSetting, v2expandedTags } from "../store";
import { DEFAULT_SETTINGS, type TagFolderSettings } from "../types";
import { applyLanguagePreference } from "../i18n";

const { FakeMenu, menuInstances, platformState, FakeItemView } = vi.hoisted(() => {
	class FakeMenuItem {
		title = "";
		icon: string | undefined;
		checked: boolean | null | undefined;
		private clickHandler: ((event: MouseEvent | KeyboardEvent) => unknown) | undefined;

		setTitle(title: string) {
			this.title = title;
			return this;
		}

		setIcon(icon: string) {
			this.icon = icon;
			return this;
		}

		setChecked(checked: boolean | null) {
			this.checked = checked;
			return this;
		}

		onClick(callback: (event: MouseEvent | KeyboardEvent) => unknown) {
			this.clickHandler = callback;
			return this;
		}

		click(event: MouseEvent | KeyboardEvent = new MouseEvent("click")) {
			return this.clickHandler?.(event);
		}
	}

	class FakeMenu {
		items: FakeMenuItem[] = [];
		mouseEvent: MouseEvent | undefined;
		position: { x: number; y: number } | undefined;
		positionDocument: Document | undefined;

		constructor() {
			menuInstances.push(this);
		}

		addItem(callback: (item: FakeMenuItem) => unknown) {
			const item = new FakeMenuItem();
			callback(item);
			this.items.push(item);
			return this;
		}

		addSeparator() {
			return this;
		}

		showAtMouseEvent(event: MouseEvent) {
			this.mouseEvent = event;
		}

		showAtPosition(position: { x: number; y: number }, doc?: Document) {
			this.position = position;
			this.positionDocument = doc;
		}
	}

	const menuInstances: FakeMenu[] = [];
	const addActionCalls: Array<{ icon: string; title: string }> = [];
	const apiVersionRequests: string[] = [];

	class FakeItemView {
		leaf: unknown;
		app: unknown;
		containerEl: HTMLElement & { empty(): void };

		constructor(leaf: unknown) {
			this.leaf = leaf;
			const containerEl = document.createElement("div") as HTMLElement & { empty(): void };
			containerEl.empty = () => {
				containerEl.replaceChildren();
			};
			this.containerEl = containerEl;
		}

		onPaneMenu() {}

		addAction(icon: string, title: string, _callback: (evt: MouseEvent) => unknown) {
			addActionCalls.push({ icon, title });
			return {};
		}
	}

	const platformState = {
		isMobile: false,
		apiVersionOk: false,
		addActionCalls,
		apiVersionRequests,
	};

	return { FakeMenu, menuInstances, platformState, FakeItemView };
});

vi.mock("obsidian", async (importOriginal) => {
	const actual = await importOriginal<typeof import("obsidian")>();
	return {
		...actual,
		Menu: FakeMenu,
		ItemView: FakeItemView,
		Platform: {
			get isMobile() {
				return platformState.isMobile;
			},
		},
		requireApiVersion(version: string) {
			platformState.apiVersionRequests.push(version);
			return platformState.apiVersionOk;
		},
		setIcon(element: HTMLElement, iconId: string) {
			const svg = element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
			svg.setAttribute("data-icon", iconId);
			element.replaceChildren(svg);
		},
	};
});

vi.mock("../V2TreeFolderComponent.svelte", () => ({ default: () => ({}) }));
vi.mock("dialog", () => ({ askString: vi.fn() }));
vi.mock("../main", () => ({ default: class {} }));

type FakeMenuInstance = (typeof menuInstances)[number];
type AnyView = TagFolderView | TagFolderList;

function createPlugin(settingsOverrides: Partial<TagFolderSettings> = {}) {
	const settings: TagFolderSettings = {
		...structuredClone(DEFAULT_SETTINGS),
		...settingsOverrides,
	};
	const plugin = {
		settings,
		saveSettings: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
		updateFileCaches: vi.fn(),
		createNewNote: vi.fn().mockResolvedValue(undefined),
		focusFile: vi.fn(),
		hoverPreview: vi.fn(),
		openScrollView: vi.fn().mockResolvedValue(undefined),
	};
	// Mirror main.ts: saving settings publishes them to the store that
	// the mounted component subscribes to.
	plugin.saveSettings.mockImplementation(() => {
		tagFolderSetting.set(plugin.settings);
		return Promise.resolve();
	});
	tagFolderSetting.set(plugin.settings);
	return plugin;
}

type TestPlugin = ReturnType<typeof createPlugin>;

function createAppStub() {
	const otherLeaf = { getViewState: () => ({ pinned: false }) };
	return {
		vault: {
			getName: () => "vault",
			getAbstractFileByPath: () => null,
		},
		commands: {
			executeCommandById: vi.fn().mockReturnValue(true),
		},
		workspace: {
			getLeavesOfType: vi.fn((_type: string) => [otherLeaf]),
			revealLeaf: vi.fn().mockResolvedValue(undefined),
			trigger: vi.fn(),
			openLinkText: vi.fn().mockResolvedValue(undefined),
		},
		otherLeaf,
	};
}

type TestApp = ReturnType<typeof createAppStub>;

function attachApp(view: AnyView, app: TestApp) {
	(view as { app: unknown }).app = app;
}

function createTagsView(plugin: TestPlugin, treeType: "tags" | "links" = "tags", leaf: object = {}) {
	const app = createAppStub();
	const view = new TagFolderView(
		leaf as WorkspaceLeaf,
		plugin as unknown as ConstructorParameters<typeof TagFolderView>[1],
		treeType,
	);
	attachApp(view, app);
	return { view, app };
}

function createListView(plugin: TestPlugin, leaf: object) {
	const app = createAppStub();
	const view = new TagFolderList(
		leaf as WorkspaceLeaf,
		plugin as unknown as ConstructorParameters<typeof TagFolderList>[1],
	);
	attachApp(view, app);
	return { view, app };
}

let openedViews: AnyView[] = [];

async function openView<T extends AnyView>(view: T): Promise<T> {
	openedViews.push(view);
	await view.onOpen();
	await tick();
	return view;
}

async function flushAsync() {
	for (let i = 0; i < 5; i++) {
		await Promise.resolve();
	}
	await tick();
}

function openPaneMenu(
	view: AnyView,
	source = "more-options",
): FakeMenuInstance {
	const menu = new FakeMenu();
	view.onPaneMenu(menu as unknown as Menu, source);
	return menu;
}

function titles(menu: FakeMenuInstance) {
	return menu.items.map((item) => item.title);
}

function itemByTitle(menu: FakeMenuInstance, title: string) {
	const item = menu.items.find((entry) => entry.title === title);
	expect(item, `menu item "${title}"`).toBeDefined();
	return item!;
}

function containerOf(view: AnyView): HTMLElement {
	return (view as unknown as { containerEl: HTMLElement }).containerEl;
}

function stubContainerRect(
	view: AnyView,
	rect: { left: number; top: number; right: number; bottom: number },
) {
	const container = containerOf(view);
	const win = container.ownerDocument.defaultView;
	expect(win).not.toBeNull();
	container.getBoundingClientRect = () =>
		new win!.DOMRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
}

function viewportOf(view: AnyView) {
	const doc = containerOf(view).ownerDocument;
	const win = doc.defaultView;
	expect(win).not.toBeNull();
	return { doc, width: win!.innerWidth, height: win!.innerHeight };
}

beforeEach(() => {
	menuInstances.length = 0;
	platformState.isMobile = false;
	platformState.apiVersionOk = false;
	platformState.addActionCalls.length = 0;
	platformState.apiVersionRequests.length = 0;
	searchString.set("");
	v2expandedTags.set(new Set<string>());
	tagFolderSetting.set(structuredClone(DEFAULT_SETTINGS));
	applyLanguagePreference("en");
	vi.stubGlobal("IntersectionObserver", class {
		observe() {}
		unobserve() {}
		disconnect() {}
	});
});

afterEach(async () => {
	for (const view of [...openedViews].reverse()) {
		await view.onClose();
	}
	openedViews = [];
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	applyLanguagePreference("en");
});

function useAffectedMobile() {
	platformState.isMobile = true;
	platformState.apiVersionOk = true;
}

describe("mobile pane-menu toolbar (Obsidian 1.16)", () => {
	it("adds every main-tree action exactly once on affected mobile and hides the custom toolbar", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ useMultiPaneList: true });
		const { view } = createTagsView(plugin);
		await openView(view);

		const container = containerOf(view);
		expect(container.querySelector(".nav-header")).toBeNull();
		expect(container.querySelector('[aria-label="New note"]')).toBeNull();
		expect(container.querySelector(".nav-files-container")).not.toBeNull();

		const menu = openPaneMenu(view);
		expect(titles(menu)).toEqual([
			"New note",
			"Change tag sort order",
			"Change item sort order",
			"Expand limit",
			"Search",
			"Switch List/Tree",
			"Collapse all",
		]);
		expect(platformState.apiVersionRequests).toContain("1.16.0");
		// Explicit pane-menu items are the single surface; no header
		// addAction buttons that core could surface a second time.
		expect(platformState.addActionCalls).toEqual([]);
	});

	it("keeps the custom toolbar and an empty pane menu on desktop and pre-1.16 mobile", async () => {
		for (const [isMobile, apiVersionOk] of [[false, true], [true, false]] as const) {
			platformState.isMobile = isMobile;
			platformState.apiVersionOk = apiVersionOk;
			const plugin = createPlugin({ useMultiPaneList: true });
			const { view } = createTagsView(plugin);
			await openView(view);
			expect(containerOf(view).querySelector(".nav-header")).not.toBeNull();
			expect(titles(openPaneMenu(view))).toEqual([]);
		}
	});

	it("offers toolbar items for any pane-menu source on affected mobile", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ useMultiPaneList: true });
		const { view } = createTagsView(plugin);
		await openView(view);

		// `source` is an open string in the API; do not depend on one
		// particular value being used by mobile for its sidebar menu.
		for (const source of ["more-options", "tab-header", "something-else"]) {
			expect(titles(openPaneMenu(view, source))).toContain("New note");
			expect(titles(openPaneMenu(view, source))).toContain("Collapse all");
		}
	});

	it("adds checked link toggles only for the link view, read fresh on each open", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ useMultiPaneList: true });
		plugin.settings.linkConfig = {
			incoming: { enabled: true, key: "" },
			outgoing: { enabled: false, key: "" },
		};
		plugin.settings.linkShowOnlyFDR = false;
		tagFolderSetting.set(plugin.settings);
		const { view } = createTagsView(plugin, "links");
		await openView(view);

		let menu = openPaneMenu(view);
		expect(titles(menu)).toEqual([
			"New note",
			"Change tag sort order",
			"Change item sort order",
			"Expand limit",
			"Search",
			"Switch List/Tree",
			"Toggle Incoming",
			"Toggle Outgoing",
			"Toggle Incoming&Outgoing",
			"Toggle Hide indirect notes",
			"Collapse all",
		]);
		expect(itemByTitle(menu, "Toggle Incoming").checked).toBe(true);
		expect(itemByTitle(menu, "Toggle Outgoing").checked).toBe(false);
		expect(itemByTitle(menu, "Toggle Incoming&Outgoing").checked).toBe(false);
		expect(itemByTitle(menu, "Toggle Hide indirect notes").checked).toBe(false);

		// Settings changed via the plugin must be reflected on reopen.
		plugin.settings.linkConfig.outgoing.enabled = true;
		plugin.settings.linkShowOnlyFDR = true;
		tagFolderSetting.set(plugin.settings);
		await tick();
		menu = openPaneMenu(view);
		expect(itemByTitle(menu, "Toggle Incoming").checked).toBe(false);
		expect(itemByTitle(menu, "Toggle Outgoing").checked).toBe(false);
		expect(itemByTitle(menu, "Toggle Incoming&Outgoing").checked).toBe(true);
		expect(itemByTitle(menu, "Toggle Hide indirect notes").checked).toBe(true);

		await itemByTitle(menu, "Toggle Outgoing").click();
		await flushAsync();
		expect(plugin.settings.linkConfig.incoming.enabled).toBe(false);
		expect(plugin.settings.linkConfig.outgoing.enabled).toBe(true);
		expect(plugin.saveSettings).toHaveBeenCalled();
	});

	it("tags view has no link toggles", async () => {
		useAffectedMobile();
		const { view } = createTagsView(createPlugin({ useMultiPaneList: true }), "tags");
		await openView(view);
		expect(titles(openPaneMenu(view))).not.toContain("Toggle Incoming");
	});

	it("wires new-note, sort, level, switch and collapse clicks through the mounted component", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ useMultiPaneList: true });
		const { view, app } = createTagsView(plugin);
		await openView(view);
		v2expandedTags.set(new Set(["a", "a/b"]));

		const menu = openPaneMenu(view);
		const evt = new MouseEvent("click", { clientX: 10, clientY: 20 });

		await itemByTitle(menu, "New note").click(evt);
		expect(app.commands.executeCommandById).toHaveBeenCalledWith("file-explorer:new-file");

		await itemByTitle(menu, "Change tag sort order").click(evt);
		const tagsMenu = menuInstances[menuInstances.length - 1];
		expect(tagsMenu).not.toBe(menu);
		expect(titles(tagsMenu)).toEqual([
			"Tag name Ascending",
			"Tag name Descending",
			"Count of items Ascending",
			"Count of items Descending",
		]);

		await itemByTitle(menu, "Change item sort order").click(evt);
		const itemsMenu = menuInstances[menuInstances.length - 1];
		expect(itemsMenu).not.toBe(menu);
		expect(titles(itemsMenu)).toHaveLength(12);
		expect(titles(itemsMenu)).toContain("Displaying name Ascending");

		await itemByTitle(menu, "Expand limit").click(evt);
		const levelMenu = menuInstances[menuInstances.length - 1];
		expect(titles(levelMenu)).toEqual(["Level 1", "Level 2", "Level 3", "Level 4", "No limit"]);

		await itemByTitle(menu, "Switch List/Tree").click(evt);
		expect(app.workspace.revealLeaf).toHaveBeenCalledWith(app.otherLeaf);

		await itemByTitle(menu, "Collapse all").click(evt);
		expect(get(v2expandedTags).size).toBe(0);
	});

	it("positions direct tag, item and level menus at the bottom-centre of the visible container on affected mobile", async () => {
		useAffectedMobile();
		const { view } = createTagsView(createPlugin({ useMultiPaneList: true }), "tags");
		await openView(view);
		const { doc, width: vw, height: vh } = viewportOf(view);

		// Partially offscreen (left and bottom): the visible intersection
		// is [0, vw/2] x [vh/4, vh]; bottom-centre is (vw/4, vh-1). The
		// click event coordinates (5, 6) must not be used.
		stubContainerRect(view, { left: -vw / 4, top: vh / 4, right: vw / 2, bottom: vh + vh / 4 });
		const pane = openPaneMenu(view);
		const evt = new MouseEvent("click", { clientX: 5, clientY: 6 });
		await itemByTitle(pane, "Change tag sort order").click(evt);
		const tagsMenu = menuInstances[menuInstances.length - 1];
		expect(tagsMenu.position).toEqual({ x: vw / 4, y: vh - 1 });
		expect(tagsMenu.positionDocument).toBe(doc);
		expect(tagsMenu.mouseEvent).toBeUndefined();

		// Each direct menu recomputes the rect fresh at open time.
		stubContainerRect(view, { left: vw / 2, top: 0, right: vw, bottom: vh / 2 });
		await itemByTitle(pane, "Change item sort order").click(new MouseEvent("click", { clientX: 1, clientY: 2 }));
		const itemsMenu = menuInstances[menuInstances.length - 1];
		expect(itemsMenu).not.toBe(tagsMenu);
		expect(itemsMenu.position).toEqual({ x: (vw / 2 + vw) / 2, y: vh / 2 - 1 });
		expect(itemsMenu.positionDocument).toBe(doc);
		expect(itemsMenu.mouseEvent).toBeUndefined();

		stubContainerRect(view, { left: 0, top: 0, right: vw / 2, bottom: vh / 2 });
		await itemByTitle(pane, "Expand limit").click(evt);
		const levelMenu = menuInstances[menuInstances.length - 1];
		expect(levelMenu.position).toEqual({ x: vw / 4, y: vh / 2 - 1 });
		expect(levelMenu.positionDocument).toBe(doc);
		expect(levelMenu.mouseEvent).toBeUndefined();
	});

	it("positions list sort at the container bottom-centre on affected mobile without a mouse event", async () => {
		useAffectedMobile();
		const { view } = createListView(createPlugin(), { togglePinned: vi.fn() });
		await view.setState(
			{ tags: ["project"], title: "project" },
			{} as ViewStateResult,
		);
		await openView(view);
		const { doc, width: vw, height: vh } = viewportOf(view);
		stubContainerRect(view, { left: 0, top: 0, right: vw, bottom: vh });

		const pane = openPaneMenu(view);
		await itemByTitle(pane, "Change sort order").click(
			new KeyboardEvent("click"),
		);
		const sortMenu = menuInstances[menuInstances.length - 1];
		expect(titles(sortMenu)).toContain("Displaying name Ascending");
		expect(sortMenu.position).toEqual({ x: vw / 2, y: vh - 1 });
		expect(sortMenu.positionDocument).toBe(doc);
		expect(sortMenu.mouseEvent).toBeUndefined();
	});

	it("uses bottom-centre (169,873) for the measured mobile sidebar rect", async () => {
		useAffectedMobile();
		const { view } = createTagsView(createPlugin({ useMultiPaneList: true }), "tags");
		await openView(view);
		const { doc } = viewportOf(view);
		const win = doc.defaultView;
		expect(win).not.toBeNull();
		const originalWidth = win!.innerWidth;
		const originalHeight = win!.innerHeight;
		Object.defineProperty(win, "innerWidth", { value: 400, configurable: true });
		Object.defineProperty(win, "innerHeight", { value: 900, configurable: true });
		try {
			// Measured on device: visible view (0,98)-(338,874), so
			// bottom-centre is ((0+338)/2, 874-1) = (169, 873).
			stubContainerRect(view, { left: 0, top: 98, right: 338, bottom: 874 });
			const pane = openPaneMenu(view);
			const evt = new MouseEvent("click", { clientX: 0, clientY: 0 });
			await itemByTitle(pane, "Change tag sort order").click(evt);
			const topMenu = menuInstances[menuInstances.length - 1];
			expect(topMenu.position).toEqual({ x: 169, y: 873 });
			expect(topMenu.positionDocument).toBe(doc);
			expect(topMenu.mouseEvent).toBeUndefined();

			await itemByTitle(pane, "Expand limit").click(evt);
			const levelMenu = menuInstances[menuInstances.length - 1];
			expect(levelMenu.position).toEqual({ x: 169, y: 873 });
			expect(levelMenu.positionDocument).toBe(doc);
		} finally {
			Object.defineProperty(win, "innerWidth", { value: originalWidth, configurable: true });
			Object.defineProperty(win, "innerHeight", { value: originalHeight, configurable: true });
		}
	});

	it("falls back to the event position for the direct tag menu when the container has no usable rect on affected mobile", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ sortTypeTag: "NAME_ASC" });
		const { view } = createTagsView(plugin);
		await openView(view);
		stubContainerRect(view, { left: 0, top: 0, right: 0, bottom: 0 });

		const pane = openPaneMenu(view);
		const evt = new MouseEvent("click", { clientX: 33, clientY: 44 });
		await itemByTitle(pane, "Change tag sort order").click(evt);
		const tagsMenu = menuInstances[menuInstances.length - 1];
		expect(tagsMenu.mouseEvent).toBe(evt);
		expect(tagsMenu.position).toBeUndefined();

		await itemByTitle(tagsMenu, "Tag name Descending").click(new MouseEvent("click", { clientX: 1, clientY: 2 }));
		await flushAsync();
		expect(plugin.settings.sortTypeTag).toBe("NAME_DESC");
	});

	it("uses the viewport centre for keyboard events when the container rect is empty on affected mobile", async () => {
		useAffectedMobile();
		const { view } = createTagsView(createPlugin({ useMultiPaneList: true }), "tags");
		await openView(view);
		const { doc, width: vw, height: vh } = viewportOf(view);
		stubContainerRect(view, { left: 0, top: 0, right: 0, bottom: 0 });
		const keyboard = () => new KeyboardEvent("click");

		const pane = openPaneMenu(view);
		await itemByTitle(pane, "Change tag sort order").click(keyboard());
		const tagsMenu = menuInstances[menuInstances.length - 1];
		expect(tagsMenu.position).toEqual({ x: vw / 2, y: vh / 2 });
		expect(tagsMenu.positionDocument).toBe(doc);
		expect(tagsMenu.mouseEvent).toBeUndefined();

		await itemByTitle(pane, "Expand limit").click(keyboard());
		const levelMenu = menuInstances[menuInstances.length - 1];
		expect(levelMenu.position).toEqual({ x: vw / 2, y: vh / 2 });
		expect(levelMenu.positionDocument).toBe(doc);
		expect(levelMenu.mouseEvent).toBeUndefined();
	});

	it("search toggles independently per pane and resets on reopen", async () => {
		useAffectedMobile();
		const plugin = createPlugin();
		const first = createTagsView(plugin);
		const second = createTagsView(plugin);
		await openView(first.view);
		await openView(second.view);
		const firstContainer = containerOf(first.view);
		const secondContainer = containerOf(second.view);
		expect(firstContainer.querySelector(".search-row")).toBeNull();
		expect(secondContainer.querySelector(".search-row")).toBeNull();

		await itemByTitle(openPaneMenu(first.view), "Search").click();
		await tick();
		expect(firstContainer.querySelector(".search-row")).not.toBeNull();
		expect(secondContainer.querySelector(".search-row")).toBeNull();
		expect(itemByTitle(openPaneMenu(first.view), "Search").checked).toBe(true);
		expect(itemByTitle(openPaneMenu(second.view), "Search").checked).toBe(false);

		await itemByTitle(openPaneMenu(second.view), "Search").click();
		await tick();
		expect(secondContainer.querySelector(".search-row")).not.toBeNull();
		expect(firstContainer.querySelector(".search-row")).not.toBeNull();

		searchString.set("query");
		await tick();
		await itemByTitle(openPaneMenu(first.view), "Search").click();
		await tick();
		expect(firstContainer.querySelector(".search-row")).toBeNull();
		expect(get(searchString)).toBe("");
		expect(secondContainer.querySelector(".search-row")).not.toBeNull();

		// A fresh mount starts hidden again (no stale visibility).
		await first.view.onClose();
		openedViews = openedViews.filter((view) => view !== first.view);
		await openView(first.view);
		expect(firstContainer.querySelector(".search-row")).toBeNull();
		expect(itemByTitle(openPaneMenu(first.view), "Search").checked).toBe(false);
	});

	it("translates pane-menu titles with the interface language", async () => {
		useAffectedMobile();
		const { view } = createTagsView(createPlugin({ useMultiPaneList: true }), "links");
		await openView(view);
		applyLanguagePreference("zh-CN");
		const menu = openPaneMenu(view);
		expect(titles(menu)).toContain("新建笔记");
		expect(titles(menu)).toContain("更改排序方式 标签");
		expect(titles(menu)).toContain("更改排序方式 条目");
		expect(titles(menu)).toContain("搜索");
		expect(titles(menu)).toContain("全部折叠");
	});

	it("keeps TagFolderList Pin once and only Pin on desktop", async () => {
		const leaf = { togglePinned: vi.fn() };
		const plugin = createPlugin();
		const { view } = createListView(plugin, leaf);
		await view.setState(
			{ tags: ["project"], title: "project" },
			{} as ViewStateResult,
		);
		await openView(view);

		platformState.isMobile = false;
		platformState.apiVersionOk = true;
		expect(titles(openPaneMenu(view))).toEqual(["Pin"]);

		useAffectedMobile();
		expect(titles(openPaneMenu(view, "tab-header"))).toEqual([
			"New note",
			"Change sort order",
			"Pin",
		]);
		const menu = openPaneMenu(view);
		expect(titles(menu)).toEqual(["New note", "Change sort order", "Pin"]);

		// List tags changed after building must be used by the click.
		await view.setState(
			{ tags: ["area/home"], title: "area/home" },
			{} as ViewStateResult,
		);
		await tick();
		await itemByTitle(menu, "Pin").click();
		expect(leaf.togglePinned).toHaveBeenCalledOnce();
		await itemByTitle(menu, "New note").click();
		await flushAsync();
		expect(plugin.createNewNote).toHaveBeenCalledWith(["area/home"]);
	});

	it("list view on affected mobile hides its toolbar and omits main-tree items", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ useMultiPaneList: true });
		const { view } = createListView(plugin, { togglePinned: vi.fn() });
		await view.setState(
			{ tags: ["project"], title: "project" },
			{} as ViewStateResult,
		);
		await openView(view);

		expect(containerOf(view).querySelector(".nav-header")).toBeNull();
		expect(titles(openPaneMenu(view))).toEqual([
			"New note",
			"Change sort order",
			"Switch List/Tree",
			"Pin",
		]);
	});

	it("list view with empty tags keeps the single sort action on affected mobile", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ useMultiPaneList: true });
		const { view } = createListView(plugin, { togglePinned: vi.fn() });
		await view.setState({ tags: [], title: "" }, {} as ViewStateResult);
		await openView(view);

		const pane = openPaneMenu(view);
		expect(titles(pane)).toEqual([
			"New note",
			"Change sort order",
			"Expand limit",
			"Search",
			"Switch List/Tree",
			"Collapse all",
			"Pin",
		]);
		await itemByTitle(pane, "Change sort order").click(new MouseEvent("click", { clientX: 0, clientY: 0 }));
		const sortMenu = menuInstances[menuInstances.length - 1];
		expect(titles(sortMenu)).toContain("Displaying name Ascending");
	});

	it("direct tag and item selections save settings and move checkmarks on reopen", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ sortTypeTag: "NAME_ASC" });
		const { view } = createTagsView(plugin);
		await openView(view);
		const tap = () => new MouseEvent("click", { clientX: 0, clientY: 0 });

		const pane = openPaneMenu(view);
		await itemByTitle(pane, "Change tag sort order").click(tap());
		const tagsMenu = menuInstances[menuInstances.length - 1];
		const descending = tagsMenu.items.find((entry) => entry.title === "Tag name Descending");
		expect(descending!.click(tap())).toBeUndefined();
		await flushAsync();
		expect(plugin.settings.sortTypeTag).toBe("NAME_DESC");

		await itemByTitle(pane, "Change item sort order").click(tap());
		const itemsMenu = menuInstances[menuInstances.length - 1];
		const fileDescending = itemsMenu.items.find((entry) => entry.title === "File name Descending");
		expect(fileDescending!.click(tap())).toBeUndefined();
		await flushAsync();
		expect(plugin.settings.sortType).toBe("NAME_DESC");
		expect(plugin.saveSettings).toHaveBeenCalled();

		await itemByTitle(openPaneMenu(view), "Change tag sort order").click(tap());
		const reopenedTags = menuInstances[menuInstances.length - 1];
		expect(reopenedTags.items.find((entry) => entry.title === "Tag name Descending")?.icon).toBe("checkmark");
		expect(reopenedTags.items.find((entry) => entry.title === "Tag name Ascending")?.icon).toBeUndefined();

		await itemByTitle(openPaneMenu(view), "Change item sort order").click(tap());
		const reopenedItems = menuInstances[menuInstances.length - 1];
		expect(reopenedItems.items.find((entry) => entry.title === "File name Descending")?.icon).toBe("checkmark");
		expect(reopenedItems.items.find((entry) => entry.title === "Displaying name Ascending")?.icon).toBeUndefined();
	});

	it("direct selection handles a rejected save without rejecting the click", async () => {
		useAffectedMobile();
		const plugin = createPlugin({ sortTypeTag: "NAME_ASC" });
		plugin.saveSettings.mockImplementationOnce(() => Promise.reject(new Error("save failed")));
		const { view } = createTagsView(plugin);
		await openView(view);
		const tap = () => new MouseEvent("click", { clientX: 0, clientY: 0 });

		const pane = openPaneMenu(view);
		await itemByTitle(pane, "Change tag sort order").click(tap());
		const tagsMenu = menuInstances[menuInstances.length - 1];
		const descending = tagsMenu.items.find((entry) => entry.title === "Tag name Descending");
		expect(descending!.click(tap())).toBeUndefined();
		await flushAsync();
		expect(plugin.settings.sortTypeTag).toBe("NAME_DESC");
	});
});
