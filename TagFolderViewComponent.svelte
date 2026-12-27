<script lang="ts">
	import {
		allViewItems,
		allViewItemsByLink,
		appliedFiles,
		performHide,
		searchString,
		tagFolderSetting,
		v2expandedTags,
	} from "./store";
	import {
		type ViewItem,
		type TagFolderSettings,
		type TREE_TYPE,
		type TagFolderListState,
	} from "./types";
	import V2TreeFolderComponent from "./V2TreeFolderComponent.svelte";
	import { resolvedLocale, t, tr } from "./i18n";
	import { onDestroy, onMount, tick } from "svelte";
	import { setIcon, type Menu } from "obsidian";
	import { trimTrailingSlash } from "./util";
	import { isVisibleInArchiveBranch, parseTagFilterPatterns } from "./tag-filters";
	import { setContext } from "svelte";
	import type { Writable } from "svelte/store";

	interface Props {
		hoverPreview: (e: MouseEvent, path: string) => void;
		openFile: (path: string, specialKey: boolean) => void;
		vaultName?: string;
		title?: string;
		tags?: string[];
		saveSettings: (setting: TagFolderSettings) => Promise<void>;
		showMenu: (
			evt: MouseEvent,
			trail: string[],
			targetTag?: string,
			targetItems?: ViewItem[],
		) => void;
		showLevelSelect: (evt: MouseEvent | KeyboardEvent) => void;
		showOrder: (evt: MouseEvent | KeyboardEvent) => void;
		showTagOrder?: (evt: MouseEvent | KeyboardEvent) => void;
		showItemOrder?: (evt: MouseEvent | KeyboardEvent) => void;
		newNote: () => void | Promise<void>;
		openScrollView: (
			leaf: undefined,
			title: string,
			tagPath: string,
			files: string[],
		) => Promise<void>;
		isViewSwitchable: boolean;
		actionPlacement?: "toolbar" | "pane-menu";
		switchView: () => void;
		viewType?: TREE_TYPE;
		stateStore?: Writable<TagFolderListState>;
	}

	let {
		hoverPreview,
		openFile,
		vaultName = "",
		title = $bindable<string>(""),
		tags = $bindable<string[]>([]),
		saveSettings,
		showMenu,
		showLevelSelect,
		showOrder,
		showTagOrder,
		showItemOrder,
		newNote,
		openScrollView,
		isViewSwitchable,
		actionPlacement = "toolbar",
		switchView,
		viewType = "tags",
		stateStore,
	}: Props = $props();

	const isMainTree = $derived(tags.length == 0);

	$effect(()=>{
		if (stateStore) {
			let unsubscribe = stateStore.subscribe((state) => {
				tags = state.tags;
				title = state.title;
			});
			return () => {
				unsubscribe();
			};
		}
	});
	// let viewItemsSrc = $state([] as ViewItem[]);

	let updatedFiles = $state([] as string[]);
	appliedFiles.subscribe(async (filenames) => {
		updatedFiles = filenames ?? [];
	});

	const viewItemsSrc = $derived.by(() => {
		if (viewType == "tags") return $allViewItems;
		return $allViewItemsByLink;
	});

	let _setting = $state($tagFolderSetting as TagFolderSettings);
	let outgoingEnabled = $state(false);
	let incomingEnabled = $state(false);
	let bothEnabled = $state(false);
	let onlyFDREnabled = $state(false);
	tagFolderSetting.subscribe((setting) => {
		_setting = setting;
		const incoming = _setting.linkConfig?.incoming?.enabled ?? false;
		const outgoing = _setting.linkConfig?.outgoing?.enabled ?? false;
		if (!incoming && !outgoing) {
			let newSet = { ..._setting };
			newSet.linkConfig.incoming.enabled = true;
			newSet.linkConfig.outgoing.enabled = true;
			if (saveSettings) saveSettings(newSet);
			bothEnabled = true;
		} else {
			outgoingEnabled = !incoming && outgoing;
			incomingEnabled = incoming && !outgoing;
			bothEnabled = incoming && outgoing;
		}
		onlyFDREnabled = _setting.linkShowOnlyFDR;
	});
	let showSearch = $state(false);
	$effect(() => {
		if ($searchString.trim() !== "") {
			showSearch = true;
		}
	});
	function toggleSearch() {
		showSearch = !showSearch;
		if (!showSearch) {
			$searchString = "";
		}
	}
	function clearSearch() {
		$searchString = "";
	}

	function doSwitch() {
		if (switchView) {
			switchView();
		}
	}
	let iconDivEl = $state<HTMLDivElement>();
	let folderIcon = $state("");

	async function switchIncoming() {
		let newSet = { ..._setting };
		newSet.linkConfig.incoming.enabled = true;
		newSet.linkConfig.outgoing.enabled = false;
		if (saveSettings) await saveSettings(newSet);
	}
	async function switchOutgoing() {
		let newSet = { ..._setting };
		newSet.linkConfig.incoming.enabled = false;
		newSet.linkConfig.outgoing.enabled = true;

		if (saveSettings) await saveSettings(newSet);
	}
	async function switchBoth() {
		let newSet = { ..._setting };
		newSet.linkConfig.incoming.enabled = true;
		newSet.linkConfig.outgoing.enabled = true;
		if (saveSettings) await saveSettings(newSet);
	}
	async function switchOnlyFDR() {
		let newSet = { ..._setting };
		newSet.linkShowOnlyFDR = !_setting.linkShowOnlyFDR;
		if (saveSettings) await saveSettings(newSet);
	}

	let observer: IntersectionObserver | undefined;

	type handler = {
		callback: (visibility: boolean) => void;
		lastState: boolean | undefined;
	};

	let observingElements = new Map<Element, handler>();
	let scrollParent: HTMLDivElement | undefined;
	let observingElQueue = [] as Element[];

	function observe(el: Element, callback: (visibility: boolean) => void) {
		if (!observer) {
			observingElQueue.push(el);
		} else {
			if (observingElQueue.length > 0) {
				observeAllQueued();
			}
		}
		if (observingElements.has(el)) {
			unobserve(el);
			observingElements.delete(el);
		}
		observingElements.set(el, { callback, lastState: undefined });
		observer?.observe(el);
	}
	function unobserve(el: Element) {
		observer?.unobserve(el);
	}

	function observeAllQueued() {
		observingElQueue.forEach((el) => {
			observer?.observe(el);
		});
		observingElQueue = [];
	}

	setContext("observer", {
		observe,
		unobserve,
	});
	onMount(() => {
		const observingOption = {
			root: scrollParent,
			rootMargin: "40px 0px",
			threshold: 0,
		};
		observer = new IntersectionObserver((ex) => {
			for (const v of ex) {
				if (observingElements.has(v.target)) {
					const tg = observingElements.get(v.target);
					if (tg && tg.lastState !== v.isIntersecting) {
						tg.lastState = v.isIntersecting;
						window.setTimeout(() => tg.callback(v.isIntersecting), 10);
					}
				}
			}
		}, observingOption);
		observeAllQueued();
		if (iconDivEl) {
			setIcon(iconDivEl, "right-triangle");
			folderIcon = `${iconDivEl.innerHTML}`;
		}
		const int = window.setInterval(() => {
			performHide.set(Date.now());
		}, 5000);

		return () => {
			window.clearInterval(int);
		};
	});
	onDestroy(() => {
		observer?.disconnect();
	});
	let headerTitle = $derived(
		title == ""
			? `${$t(viewType == "tags" ? "Tags" : "Links")}: ${vaultName}`
			: $t("Items: {title}", { title }),
	);
	const viewItems = $derived.by(() => {
		if (!viewItemsSrc) {
			return [];
		}
		if (isMainTree) {
			return viewItemsSrc;
		}

		let items = viewItemsSrc;
		const lowerTags = tags.map((e) => e.toLowerCase());
		for (const tag of lowerTags) {
			items = items.filter((e) =>
				e.tags.some((e) => (e.toLowerCase() + "/").startsWith(tag)),
			);
		}

		const firstLevel = trimTrailingSlash(tags.first() ?? "").toLowerCase();

		// Processing archive tags
		const archiveTags = parseTagFilterPatterns(_setting.archiveTags);

		return items.filter((item) => isVisibleInArchiveBranch(item.tags, firstLevel, archiveTags));
	});

	const componentHash = `${Math.random()}`;
	setContext("viewID", componentHash);

	function closeAllOpenedFolders() {
		v2expandedTags.update((prev) => {
			prev.clear();
			return prev;
		});
	}

	interface ViewAction {
		id: string;
		title: string;
		icon: string;
		onClick: (evt: MouseEvent | KeyboardEvent) => void | Promise<void>;
		checked?: boolean;
	}

	function toolbarIcon(node: HTMLElement, iconId: string) {
		setIcon(node, iconId);
	}

	const viewActions = $derived.by((): ViewAction[] => {
		const actions: ViewAction[] = [
			{ id: "new-note", title: "New note", icon: "lucide-edit", onClick: newNote },
		];
		if (actionPlacement == "pane-menu" && isMainTree && showTagOrder && showItemOrder) {
			actions.push(
				{ id: "tag-sort-order", title: "Change tag sort order", icon: "lucide-sort-asc", onClick: showTagOrder },
				{ id: "item-sort-order", title: "Change item sort order", icon: "lucide-sort-asc", onClick: showItemOrder },
			);
		} else {
			actions.push(
				{ id: "sort-order", title: "Change sort order", icon: "lucide-sort-asc", onClick: showOrder },
			);
		}
		if (isMainTree) {
			actions.push(
				{ id: "expand-limit", title: "Expand limit", icon: "stacked-levels", onClick: showLevelSelect },
				{ id: "search", title: "Search", icon: "search", onClick: toggleSearch, checked: showSearch },
			);
		}
		if (isViewSwitchable) {
			actions.push({
				id: "switch-view",
				title: "Switch List/Tree",
				icon: "lucide-arrow-left-right",
				onClick: doSwitch,
			});
		}
		if (viewType == "links") {
			actions.push(
				{
					id: "toggle-incoming",
					title: "Toggle Incoming",
					icon: "links-coming-in",
					onClick: switchIncoming,
					checked: incomingEnabled,
				},
				{
					id: "toggle-outgoing",
					title: "Toggle Outgoing",
					icon: "links-going-out",
					onClick: switchOutgoing,
					checked: outgoingEnabled,
				},
				{
					id: "toggle-both",
					title: "Toggle Incoming&Outgoing",
					icon: "lucide-link-2",
					onClick: switchBoth,
					checked: bothEnabled,
				},
				{
					id: "toggle-hide-indirect",
					title: "Toggle Hide indirect notes",
					icon: "link",
					onClick: switchOnlyFDR,
					checked: onlyFDREnabled,
				},
			);
		}
		if (isMainTree) {
			actions.push({
				id: "collapse-all",
				title: "Collapse all",
				icon: "lucide-chevrons-down-up",
				onClick: closeAllOpenedFolders,
			});
		}
		return actions;
	});

	function paneActionTitle(action: ViewAction): string {
		if ($resolvedLocale == "zh-CN" && action.id == "tag-sort-order") {
			return `${tr("Change sort order")} ${tr("Tags")}`;
		}
		if ($resolvedLocale == "zh-CN" && action.id == "item-sort-order") {
			return `${tr("Change sort order")} ${tr("Items")}`;
		}
		return tr(action.title);
	}

	/**
	 * Adds the toolbar actions to a pane menu using this component's
	 * current state and callbacks. Called by the view on mobile
	 * 1.16+ (see TagFolderViewBase.onPaneMenu) where the custom
	 * toolbar rendered by this component is hidden.
	 */
	export function addPaneMenuItems(menu: Menu) {
		for (const action of viewActions) {
			menu.addItem((item) => {
				item.setTitle(paneActionTitle(action)).setIcon(action.icon);
				if (action.checked !== undefined) {
					item.setChecked(action.checked);
				}
				item.onClick(action.onClick);
				return item;
			});
		}
	}
</script>

<div hidden bind:this={iconDivEl}></div>
{#if actionPlacement === "toolbar"}
<div class="nav-header">
	<div class="nav-buttons-container tagfolder-buttons-container">
		{#each viewActions as action (action.id)}
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="clickable-icon nav-action-button"
				class:is-active={action.checked}
				aria-label={$t(action.title)}
				onclick={action.onClick}
				use:toolbarIcon={action.icon}
			></div>
		{/each}
	</div>
</div>
{/if}
{#if showSearch && isMainTree}
	<div class="search-row">
		<div class="search-input-container global-search-input-container">
			<input
				type="search"
				spellcheck="false"
				placeholder={$t("Type to start search...")}
				bind:value={$searchString}
			/>
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="search-input-clear-button"
				aria-label={$t("Clear search")}
				style="display:{$searchString.trim() == '' ? 'none' : ''};"
				onclick={clearSearch}
			></div>
		</div>
	</div>
{/if}
<div class="nav-files-container node-insert-event" bind:this={scrollParent}>
	<V2TreeFolderComponent
		{viewType}
		items={viewItems}
		{folderIcon}
		thisName={""}
		isRoot={true}
		{showMenu}
		{openFile}
		{isMainTree}
		{hoverPreview}
		{openScrollView}
		depth={1}
		{headerTitle}
	/>
</div>

<style>
	.nav-files-container {
		height: 100%;
	}
</style>
