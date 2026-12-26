import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, tick, unmount, type ComponentProps } from "svelte";
import { writable } from "svelte/store";
import TagFolderViewComponent from "../TagFolderViewComponent.svelte";
import { searchString, tagFolderSetting } from "../store";
import { DEFAULT_SETTINGS, type TagFolderListState } from "../types";
import { applyLanguagePreference } from "../i18n";

vi.mock("../V2TreeFolderComponent.svelte", () => ({ default: () => ({}) }));

vi.mock("obsidian", async (importOriginal) => ({
	...await importOriginal<typeof import("obsidian")>(),
	setIcon(element: HTMLElement, iconId: string) {
		const svg = element.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
		svg.setAttribute("data-icon", iconId);
		element.replaceChildren(svg);
	},
}));

type ViewProps = ComponentProps<typeof TagFolderViewComponent>;

let target: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;

beforeEach(() => {
	target = window.document.createElement("div");
	window.document.body.append(target);
	searchString.set("");
	tagFolderSetting.set(structuredClone(DEFAULT_SETTINGS));
	vi.stubGlobal("IntersectionObserver", class {
		observe() {}
		unobserve() {}
		disconnect() {}
	});
});

afterEach(async () => {
	if (component) await unmount(component);
	component = undefined;
	target.remove();
	vi.unstubAllGlobals();
	applyLanguagePreference("en");
});

async function renderToolbar(overrides: Partial<ViewProps> = {}) {
	const showOrder = vi.fn();
	component = mount(TagFolderViewComponent, {
		target,
		props: {
			hoverPreview: vi.fn(),
			openFile: vi.fn(),
			saveSettings: vi.fn().mockResolvedValue(undefined),
			showMenu: vi.fn(),
			showLevelSelect: vi.fn(),
			showOrder,
			newNote: vi.fn(),
			openScrollView: vi.fn().mockResolvedValue(undefined),
			isViewSwitchable: false,
			switchView: vi.fn(),
			...overrides,
		},
	});
	await tick();
	return showOrder;
}

function sortButton() {
	const button = target.querySelector<HTMLElement>('[aria-label="Change sort order"]');
	expect(button).not.toBeNull();
	expect(button?.querySelector('svg[data-icon="lucide-sort-asc"]')).not.toBeNull();
	return button!;
}

describe("sort toolbar", () => {
	it("updates the list sort button when the interface language changes", async () => {
		await renderToolbar({ tags: ["project"] });
		sortButton();
		applyLanguagePreference("zh-CN");
		await tick();
		expect(target.querySelector('[aria-label="更改排序方式"]')).not.toBeNull();
		expect(target.querySelector('[aria-label="Change sort order"]')).toBeNull();
	});

	it.each([["project"], ["project/client"]])(
		"shows an initialised sort button on a list filtered by %s",
		async (tag) => {
			const showOrder = await renderToolbar({ tags: [tag] });
			const event = new MouseEvent("click", { bubbles: true, clientX: 20, clientY: 30 });
			sortButton().dispatchEvent(event);

			expect(showOrder).toHaveBeenCalledOnce();
			expect(showOrder.mock.calls[0][0]).toBe(event);
			expect(target.querySelector('[aria-label="Expand limit"]')).toBeNull();
			expect(target.querySelector('[aria-label="Search"]')).toBeNull();
		},
	);

	it("keeps the sort button available when list state supplies and changes its tags", async () => {
		const stateStore = writable<TagFolderListState>({ tags: ["project"], title: "project" });
		const showOrder = await renderToolbar({ stateStore });
		sortButton();
		expect(target.querySelector('[aria-label="Expand limit"]')).toBeNull();
		expect(target.querySelector('[aria-label="Search"]')).toBeNull();

		stateStore.set({ tags: ["area/home"], title: "area/home" });
		await tick();
		sortButton().click();
		expect(showOrder).toHaveBeenCalledOnce();
	});

	it("renders links actions in the shared order with matching icons and active states", async () => {
		await renderToolbar({ viewType: "links", isViewSwitchable: true });
		const buttons = Array.from(target.querySelectorAll<HTMLElement>(".nav-action-button"));
		expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
			"New note",
			"Change sort order",
			"Expand limit",
			"Search",
			"Switch List/Tree",
			"Toggle Incoming",
			"Toggle Outgoing",
			"Toggle Incoming&Outgoing",
			"Toggle Hide indirect notes",
			"Collapse all",
		]);
		expect(
			buttons.map((button) => button.querySelector(":scope > svg")?.getAttribute("data-icon")),
		).toEqual([
			"lucide-edit",
			"lucide-sort-asc",
			"stacked-levels",
			"search",
			"lucide-arrow-left-right",
			"links-coming-in",
			"links-going-out",
			"lucide-link-2",
			"link",
			"lucide-chevrons-down-up",
		]);
		const byLabel = (label: string) =>
			buttons.find((button) => button.getAttribute("aria-label") === label);
		expect(byLabel("Toggle Incoming&Outgoing")?.classList.contains("is-active")).toBe(true);
		expect(byLabel("Toggle Hide indirect notes")?.classList.contains("is-active")).toBe(true);
		expect(byLabel("Toggle Incoming")?.classList.contains("is-active")).toBe(false);
		expect(byLabel("Search")?.classList.contains("is-active")).toBe(false);

		byLabel("Search")!.click();
		await tick();
		expect(byLabel("Search")?.classList.contains("is-active")).toBe(true);
	});

	it.each(["tags", "links"] as const)("preserves the %s tree toolbar", async (viewType) => {
		const showOrder = await renderToolbar({ viewType });
		sortButton().click();

		expect(showOrder).toHaveBeenCalledOnce();
		expect(target.querySelector('[aria-label="Expand limit"]')).not.toBeNull();
		expect(target.querySelector('[aria-label="Search"]')).not.toBeNull();
	});
});
