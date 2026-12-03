import { getAssetIdByName } from '@valenced/assets'
import SearchInput from '@valenced/components/SearchInput'
import { Design } from '@valenced/discord/design'
import { ReactNativeSafeAreaContext } from '@valenced/externals/react-native-safe-area-context'
import { FlashList as Shopify } from '@valenced/externals/shopify'
import { getModules, lookupModule } from '@valenced/modules/finders'
import {
	withDependencies,
	withName,
	withProps,
} from '@valenced/modules/finders/filters'
import {
	cloneElement,
	createContext,
	Fragment,
	memo,
	startTransition,
	useContext,
	useEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'
import * as Native from 'react-native'
import { createDragMotion } from './drag'
import { focusMenus } from './focus'
import { reportActionFailure } from './index'
import { createDrawerMotion } from './motion'
import { getNative, withStoreDependencies } from './native'
import { DefaultSettings } from './settings'
import type { JsonStorage } from '@valenced/json-storage'

const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value))
const unsubscribed = () => () => {}

import {
	computeGuildDockSpecs,
	DOCK_ITEM_GAP,
	DOCK_PADDING,
	filteredItems,
	moveToSlot,
	orderedDms,
	reuseArray,
} from './data'
import type * as t from './types'

export const DOCK_REST_OFFSET = 6
const VIEW_OPTIONS = [
	['servers', 'Servers'],
	['dms', 'Direct Messages'],
] as const
const FILTER_OPTIONS = [
	['all', 'All'],
	['unread', 'Unreads'],
] as const

export function createServerDrawer(
	jsonStorage: JsonStorage<t.ServerDrawerPreferences>,
	signal: AbortSignal,
) {
	const { FlashList } = Shopify
	const {
		ChannelStore,
		ContextMenu,
		contextMenu,
		createStyles,
		FluxUtils,
		GuildReadStateStore,
		GuildStore,
		PrivateChannelSortStore,
		ReadStateStore,
		RelationshipStore,
		rawColors,
		SelectedChannelStore,
		SelectedGuildStore,
		SortedGuildStore,
		semanticColors,
		UserGuildSettingsStore,
		UserStore,
		useToken,
	} = getNative()
	const BORDER_WIDTH = 1
	const ICON_SIZE = 52
	const ITEM_WIDTH = ICON_SIZE + 12
	const ITEM_GAP = 12
	const SIDE_PADDING = 16

	// Background themes turn Discord's surfaces translucent; the drawer always stays solid.
	const opaque = (color: string) =>
		/^#[0-9a-f]{8}$/i.test(color) ? color.slice(0, 7) : color

	const FLOATING_YOU_BAR = Native.Platform.OS === 'ios'
	const YOU_BAR_JOIN_DEPTH = FLOATING_YOU_BAR ? 0 : 24

	const FLOATING_PANEL_STYLE: Native.ViewStyle | undefined = FLOATING_YOU_BAR
		? {
				borderBottomLeftRadius: 24,
				borderBottomRightRadius: 24,
				borderBottomWidth: BORDER_WIDTH,
				boxShadow: `0px -6px 24px ${'rgba(0, 0, 0, 0.28)'}`,
			}
		: undefined

	const FLOATING_FOLDER_STYLE: Native.ViewStyle | undefined = FLOATING_YOU_BAR
		? { boxShadow: `0px 12px 32px ${'rgba(0, 0, 0, 0.4)'}` }
		: undefined

	const LONG_PRESS_MS = Native.Platform.OS === 'android' ? 350 : 500
	const MOVE_DWELL_MS = 120
	const MERGE_DWELL_MS = 350
	const CENTER = { alignItems: 'center', justifyContent: 'center' } as const
	const ROW = { alignItems: 'center', flexDirection: 'row' } as const
	const EMPTY_SNAPSHOT: t.ServerDrawerSnapshot = Object.freeze({
		nodes: [],
		directMessages: [],
	})

	const useStyles = createStyles({
		mentionBadge: {
			...CENTER,
			backgroundColor: semanticColors.STATUS_DANGER,
			borderColor: semanticColors.BACKGROUND_BASE_LOWEST,
			borderRadius: 10,
			borderWidth: 2,
			paddingHorizontal: 4,
			position: 'absolute',
		},
		unreadBadge: {
			backgroundColor: semanticColors.TEXT_DEFAULT,
			borderColor: semanticColors.BACKGROUND_BASE_LOWEST,
			borderRadius: 7,
			borderWidth: 2,
			position: 'absolute',
		},
		compactSelection: {
			borderColor: semanticColors.TEXT_MUTED,
			borderWidth: 3,
			bottom: -3,
			left: -3,
			position: 'absolute',
			right: -3,
			top: -3,
		},
		listItem: {
			alignItems: 'center',
			borderRadius: 12,
			flexDirection: 'row',
			gap: 14,
			minHeight: 68,
			paddingHorizontal: 10,
			width: '100%',
		},
		gridItem: { alignItems: 'center', minHeight: 82, width: ITEM_WIDTH },
		selectionRing: { ...CENTER, borderWidth: 3, height: 62, width: 62 },
		gridLabel: { marginTop: 4, textAlign: 'center', width: 68 },
		previewFrame: {
			alignItems: 'center',
			backgroundColor: semanticColors.BACKGROUND_SECONDARY_ALT,
			borderColor: semanticColors.BORDER_SUBTLE,
			borderWidth: 1,
			elevation: 18,
			shadowColor: rawColors.BLACK,
			shadowOffset: { height: 8, width: 0 },
			shadowRadius: 12,
		},
		listPreview: {
			borderRadius: 14,
			flexDirection: 'row',
			gap: 14,
			height: 68,
			paddingHorizontal: 10,
			shadowOpacity: 0.35,
		},
		gridPreview: {
			borderRadius: 20,
			minHeight: 82,
			paddingTop: 5,
			shadowOpacity: 0.4,
			width: ITEM_WIDTH,
		},
		folderInput: {
			color: semanticColors.TEXT_DEFAULT,
			fontSize: 20,
			padding: 4,
			borderBottomWidth: 1,
			borderColor: semanticColors.TEXT_BRAND,
		},
		dmButton: {
			...CENTER,
			backgroundColor: semanticColors.BACKGROUND_SECONDARY_ALT,
			borderRadius: 16,
		},
		dockDivider: {
			alignSelf: 'center',
			backgroundColor: semanticColors.BORDER_SUBTLE,
			marginHorizontal: -5.5,
			width: 1,
		},
		dockRow: {
			...ROW,
			gap: DOCK_ITEM_GAP,
			paddingHorizontal: DOCK_PADDING / 2,
		},
		emptyContainer: { ...CENTER, minHeight: 180, padding: 24 },
		header: { ...ROW, minHeight: 50, paddingHorizontal: 12 },
		searchRow: { gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
		handle: { ...CENTER, height: 16, width: '100%' },
		handleBar: {
			backgroundColor: semanticColors.TEXT_MUTED,
			borderRadius: 3,
			height: 5,
			opacity: 0.5,
			width: 38,
		},
		exitTarget: {
			...CENTER,
			width: 56,
			height: 56,
			position: 'absolute',
			zIndex: 110,
			elevation: 65,
		},
		folderBackdrop: {
			alignItems: 'center',
			bottom: 0,
			justifyContent: 'center',
			left: 0,
			position: 'absolute',
			right: 0,
			top: 0,
			zIndex: 60,
		},
		folderPanel: {
			alignItems: 'center',
			backgroundColor: semanticColors.BACKGROUND_SECONDARY_ALT,
			borderRadius: 40,
			elevation: 45,
			overflow: 'hidden',
		},
		folderPage: {
			alignContent: 'flex-start',
			...ROW,
			flexWrap: 'wrap',
			gap: 8,
			paddingBottom: 28,
			paddingHorizontal: 10,
			paddingTop: 52,
		},
		folderHeading: { position: 'absolute', top: 8, left: 20, right: 20 },
		pageDots: {
			alignItems: 'center',
			bottom: 8,
			flexDirection: 'row',
			gap: 5,
			justifyContent: 'center',
			position: 'absolute',
		},
		pageDot: {
			borderRadius: 3,
			height: 7,
			marginHorizontal: 4,
			marginVertical: 10,
			width: 7,
		},
		dragPreview: { elevation: 60, position: 'absolute', top: 0, zIndex: 100 },
		drawerBackdrop: {
			bottom: 0,
			left: 0,
			position: 'absolute',
			right: 0,
			top: 0,
			zIndex: 0,
		},
		drawerPanel: {
			backgroundColor: semanticColors.BACKGROUND_BASE_LOWEST,
			borderColor: semanticColors.BORDER_SUBTLE,
			borderTopLeftRadius: 24,
			borderTopRightRadius: 24,
			borderWidth: BORDER_WIDTH,
			borderBottomWidth: 0,
			elevation: 0,
			overflow: 'hidden',
			position: 'absolute',
			zIndex: 0,
		},
		compactFace: {
			backgroundColor: semanticColors.BACKGROUND_BASE_LOWEST,
			position: 'absolute',
			top: 16,
			left: 0,
			right: 0,
			zIndex: 2,
		},
		expandedFace: {
			backgroundColor: semanticColors.BACKGROUND_BASE_LOWEST,
			position: 'absolute',
			left: 0,
			right: 0,
			top: 16,
			zIndex: 1,
		},
	})

	function getDrawerGeometry(
		width: number,
		height: number,
		layout: t.DrawerLayout,
	) {
		const dockSpecs = computeGuildDockSpecs(width - 16)
		const grid = layout === 'grid'
		const contentWidth = dockSpecs.dockWidth - SIDE_PADDING * 2
		const columns = grid
			? Math.max(
					3,
					Math.floor((contentWidth + ITEM_GAP) / (ITEM_WIDTH + ITEM_GAP)),
				)
			: 1
		const columnStep = grid
			? Math.max(
					ITEM_WIDTH + ITEM_GAP,
					(contentWidth - ITEM_WIDTH) / (columns - 1),
				)
			: ITEM_WIDTH
		const previewWidth = grid
			? ITEM_WIDTH
			: Math.max(1, dockSpecs.dockWidth - 20)

		return {
			dockSpecs,
			grid,
			columns,
			columnStep,
			previewWidth,
			// FlashList owns equal-width cells; offset their contents to preserve the drag column step.
			columnOffset: grid
				? columnStep - (contentWidth - BORDER_WIDTH * 2) / columns
				: 0,
			drawerHeight: Math.max(dockSpecs.dockHeight, height - 32),
			panelLeft: Math.max(0, Math.round((width - dockSpecs.dockWidth) / 2)),
		}
	}

	function Icon({
		name,
		color,
		size = 24,
		label,
		onPress,
		buttonSize = 44,
	}: t.IconProps) {
		const image = (
			<Native.Image
				source={getAssetIdByName(name)}
				style={{ width: size, height: size, tintColor: color }}
			/>
		)

		return label ? (
			<Native.Pressable
				accessibilityLabel={label}
				accessibilityRole="button"
				onPress={onPress}
				style={{ ...CENTER, height: buttonSize, width: buttonSize }}
			>
				{image}
			</Native.Pressable>
		) : (
			image
		)
	}

	const initials = (name: string) =>
		name
			.trim()
			.split(/\s+/u)
			.slice(0, 2)
			.map(piece => piece[0])
			.join('')
			.toUpperCase() || '?'

	function createController() {
		const [iconUtils] = lookupModule(
			withProps<{
				getGuildIconURL(props: {
					id: string
					icon: string
					size: number
					canAnimate: boolean
				}): string
				getChannelIconURL(props: {
					id: string
					icon: string
					size: number
				}): string
			}>('getGuildIconURL', 'getChannelIconURL'),
		)
		const [actions] = lookupModule(
			withProps<{
				moveById(source: string | number, target: string | number): void
				createGuildFolderLocal(ids: string[], name: undefined): void
				editGuildFolderLocal(
					id: string | number | undefined,
					ids: string[],
					name?: string,
				): void
			}>('moveById', 'createGuildFolderLocal', 'editGuildFolderLocal').and(
				withStoreDependencies(
					'ExpandedGuildFolderStore',
					'SelectedGuildStore',
					'GuildStore',
				),
			),
		)
		const [folderSettings] = lookupModule(
			withProps<{
				saveGuildFolders(folders: t.NativeGuildFolder[]): Promise<void>
			}>('saveGuildFolders').and(
				withStoreDependencies(
					'ClientThemesBackgroundStore',
					'SelectivelySyncedUserSettingsStore',
					'ThemeStore',
				),
			),
		)
		const [channelNavigation, channelNavigationId] = lookupModule(
			withProps<{ transitionToChannel(id: string, options: object): void }>(
				'transitionToChannel',
			)
				.and(withStoreDependencies('ChannelStore'))
				.and(
					withDependencies(
						withDependencies.partial([
							null,
							null,
							withDependencies.relative(1),
							withDependencies.relative(2),
						]),
					),
				),
		)
		if (channelNavigationId === undefined)
			throw new Error('Server Drawer: native channel navigation is unavailable')
		const [guildBarNavigation] = lookupModule(
			withName<(id: string) => void>(
				'transitionGuildsBarToGuildOrOpenSelectedChannel',
			)
				.and(
					withStoreDependencies('SelectedChannelStore', 'SelectedGuildStore'),
				)
				.and(
					withDependencies(withDependencies.unordered([channelNavigationId])),
				),
		)

		const nativeActions = [
			actions?.moveById,
			actions?.createGuildFolderLocal,
			actions?.editGuildFolderLocal,
			guildBarNavigation,
			channelNavigation?.transitionToChannel,
			folderSettings?.saveGuildFolders,
		]
		if (
			!iconUtils ||
			!actions ||
			!folderSettings ||
			!channelNavigation ||
			!guildBarNavigation ||
			nativeActions.some(action => typeof action !== 'function')
		)
			throw new Error(
				'ServerDrawer: a native guild, navigation or account sync action is unavailable',
			)

		const persistFolders = async () => {
			try {
				// Local actions update the tree; the native saver queues the account settings update.
				await folderSettings.saveGuildFolders(
					SortedGuildStore.getGuildFolders().map(
						(entry: t.NativeGuildFolder) => ({
							...entry,
							guildIds: [...entry.guildIds],
						}),
					),
				)
			} catch (error) {
				reportActionFailure('sync folder changes to your account', error)
			}
		}

		const mutate = (action: () => void) => {
			action()
			persistFolders()
		}

		const folder = (id: string): t.NativeGuildFolder | undefined =>
			SortedGuildStore.getGuildFolderById(Number(id))

		const editFolder = (
			current: t.NativeGuildFolder,
			guildIds = current.guildIds,
			name = current.folderName,
		) =>
			mutate(() =>
				actions.editGuildFolderLocal(current.folderId, guildIds, name),
			)

		const guildExists = (id: string) => !!GuildStore.getGuild(id)

		const badge = (store: t.ReadStore, id: string): t.BadgeState => ({
			mentionCount: store.getMentionCount(id),
			unread: store.hasUnread(id),
		})

		const preferNicknames = () =>
			(jsonStorage.cache ?? DefaultSettings).preferFriendNicknames ?? true

		const guildCache = new Map<string, { icon?: string; item: t.DrawerGuild }>()
		const folderCache = new Map<string, t.DrawerFolder>()
		const dmCache = new Map<string, { artworkKey: string; item: t.DirectMessage }>()
		let cachedNodes: readonly t.DrawerNode[] = EMPTY_SNAPSHOT.nodes
		let cachedDms: readonly t.DirectMessage[] = EMPTY_SNAPSHOT.directMessages

		const buildNodes = (): readonly t.DrawerNode[] => {
			const nodes: t.DrawerNode[] = []
			const seenGuilds = new Set<string>()
			const seenFolders = new Set<string>()
			for (const folder of SortedGuildStore.getGuildFolders()) {
				const folderId = folder.folderId == null ? undefined : String(folder.folderId)
				const children: t.DrawerGuild[] = []
				let mentionCount = 0
				let unread = false
				for (const id of folder.guildIds) {
					const guild = GuildStore.getGuild(id)
					if (!guild?.name?.trim()) continue
					seenGuilds.add(id)
					const count = GuildReadStateStore.getMentionCount(id)
					const hasUnread = GuildReadStateStore.hasUnread(id) || count > 0
					const old = guildCache.get(id)
					const sameIcon = old !== undefined && old.icon === guild.icon
					let item = old?.item
					if (!item || !sameIcon || item.name !== guild.name ||
						item.folderId !== folderId || item.mentionCount !== count || item.unread !== hasUnread) {
						item = {
							id, kind: 'guild', name: guild.name, folderId,
							mentionCount: count, unread: hasUnread,
							avatarUri: sameIcon ? old.item.avatarUri : guild.icon ? iconUtils.getGuildIconURL({ id, icon: guild.icon, size: 128, canAnimate: false }) : undefined,
							animatedAvatarUri: sameIcon ? old.item.animatedAvatarUri : guild.icon?.startsWith('a_') ? iconUtils.getGuildIconURL({ id, icon: guild.icon, size: ICON_SIZE, canAnimate: true }) : undefined,
						}
						guildCache.set(id, { icon: guild.icon, item })
					}
					children.push(item)
					mentionCount += count
					unread ||= hasUnread
				}
				if (folderId === undefined) {
					for (const child of children) nodes.push(child)
					continue
				}
				seenFolders.add(folderId)
				const old = folderCache.get(folderId)
				const name = folder.folderName?.trim() || undefined
				const color = folder.folderColor
				const stableChildren = reuseArray(old?.children, children)
				const item: t.DrawerFolder = old && old.children === stableChildren &&
					old.name === name && old.color === color &&
					old.mentionCount === mentionCount && old.unread === unread ? old : {
					id: folderId, kind: 'folder', children: stableChildren, name, color, mentionCount, unread,
				}
				folderCache.set(folderId, item)
				nodes.push(item)
			}
			for (const id of guildCache.keys()) if (!seenGuilds.has(id)) guildCache.delete(id)
			for (const id of folderCache.keys()) if (!seenFolders.has(id)) folderCache.delete(id)
			return (cachedNodes = reuseArray(cachedNodes, nodes))
		}

		const buildDms = (): readonly t.DirectMessage[] => {
			const items: t.DirectMessage[] = []
			const seen = new Set<string>()
			const nicknames = preferNicknames()
			for (const id of PrivateChannelSortStore.getPrivateChannelIds()) {
				const channel = ChannelStore.getChannel(id)
				if (!channel || (channel.type !== 1 && channel.type !== 3)) continue
				seen.add(id)
				let first: t.NativeUser | undefined
				let firstId: string | undefined
				const names: string[] = []
				for (const recipient of channel.recipients ?? []) {
					const user = UserStore.getUser(recipient)
					if (!user) continue
					if (!first) { first = user; firstId = recipient }
					if (!channel.name) names.push((nicknames && RelationshipStore.getNickname(recipient)) || user.globalName || user.username)
				}
				const name = channel.name || names.join(', ') || 'Direct Message'
				const artworkKey = JSON.stringify([channel.type, channel.icon, firstId, first?.avatar, first?.username])
				const count = ReadStateStore.getMentionCount(id)
				const unread = ReadStateStore.hasUnread(id)
				const old = dmCache.get(id)
				const sameArtwork = old !== undefined && old.artworkKey === artworkKey
				let item = old?.item
				if (!item || !sameArtwork || item.name !== name || item.mentionCount !== count || item.unread !== unread) {
					item = {
						id, name, mentionCount: count, unread,
						avatarUri: sameArtwork ? old.item.avatarUri : channel.type === 1 ? first?.getAvatarURL?.(undefined, 128, false) :
							channel.icon ? iconUtils.getChannelIconURL({ id, icon: channel.icon, size: 128 }) : undefined,
						animatedAvatarUri: sameArtwork ? old.item.animatedAvatarUri : channel.type === 1 && first?.avatar?.startsWith('a_') ?
							first.getAvatarURL(undefined, ICON_SIZE, true) : undefined,
					}
					dmCache.set(id, { artworkKey, item })
				}
				items.push(item)
			}
			for (const id of dmCache.keys()) if (!seen.has(id)) dmCache.delete(id)
			return (cachedDms = reuseArray(cachedDms, items))
		}

		return {
			markAllRead() {
				const [markGuildsAsRead] = lookupModule(
					withName<t.MarkGuildsAsRead>('markGuildsAsRead').and(
						withStoreDependencies(
							'GuildOnboardingPromptsStore',
							'ActiveJoinedThreadsStore',
							'ReadStateStore',
						),
					),
				)
				const [readActions] = lookupModule(
					withProps<t.ReadActions & { ackChannel: unknown }>(
						'bulkAck',
						'ackChannel',
					).and(
						withStoreDependencies(
							'ActiveJoinedThreadsStore',
							'ChannelStore',
							'GuildCategoryStore',
						),
					),
				)
				const [readTypes] = lookupModule(
					withProps<{ ReadStateTypes: { CHANNEL: number } }>('ReadStateTypes'),
				)
				const ReadStateTypes = readTypes?.ReadStateTypes

				if (
					typeof markGuildsAsRead !== 'function' ||
					typeof readActions?.bulkAck !== 'function' ||
					typeof ReadStateTypes?.CHANNEL !== 'number' ||
					typeof ReadStateStore.lastMessageId !== 'function'
				) {
					throw new Error(
						'ServerDrawer: native mark read actions are unavailable',
					)
				}

				const channels = PrivateChannelSortStore.getPrivateChannelIds().map(
					(channelId: string) => ({
						channelId,
						readStateType: ReadStateTypes.CHANNEL,
						messageId: ReadStateStore.lastMessageId(channelId),
					}),
				)
				markGuildsAsRead(
					SortedGuildStore.getGuildFolders().flatMap(
						(folder: t.NativeGuildFolder) => folder.guildIds,
					),
					'ServerDrawer',
				)
				if (channels.length) readActions.bulkAck(channels)
			},

			serverSnapshot: buildNodes,
			dmSnapshot: buildDms,

			// Native actions return void; false means the item or route is no longer available.
			selectGuild: (id: string): void | false =>
				guildExists(id) ? guildBarNavigation(id) : false,

			selectPrivateChannel: (id: string): void | false =>
				ChannelStore.getChannel(id)
					? channelNavigation.transitionToChannel(id, {})
					: false,

			commitDrop(
				sourceId: string,
				targetId: string,
				mode: 'move' | 'merge' | 'exit',
			) {
				const target = folder(targetId)
				// An exit edits full native membership; omitted members become standalone servers.
				if (mode === 'exit')
					return (
						!!target?.guildIds.includes(sourceId) &&
						editFolder(
							target,
							target.guildIds.filter(id => id !== sourceId),
						)
					)
				const source = mode === 'move' ? folder(sourceId) : undefined
				if (
					sourceId === targetId ||
					(!source && !guildExists(sourceId)) ||
					(!target && !guildExists(targetId))
				)
					return false

				if (mode === 'move')
					return mutate(() => {
						const folders = SortedGuildStore.getGuildFolders()
						const siblings =
							folders.find(
								entry =>
									entry.folderId !== undefined &&
									entry.guildIds.includes(sourceId),
							)?.guildIds ??
							folders.map(entry => entry.folderId ?? entry.guildIds[0])
						moveToSlot(
							(from, to) => actions.moveById(from, to),
							siblings,
							source?.folderId ?? sourceId,
							target?.folderId ?? targetId,
						)
					})
				return target
					? !target.guildIds.includes(sourceId) &&
							editFolder(target, [...target.guildIds, sourceId])
					: mutate(() =>
							actions.createGuildFolderLocal([targetId, sourceId], undefined),
						)
			},

			renameFolder(id: string, name: string) {
				const current = folder(id)

				return !!current && editFolder(current, undefined, name.trim())
			},

			openCreateGuild() {
				const [, navigationId] = lookupModule(
					withProps('pushLazy', 'popWithKey'),
				)
				if (navigationId === undefined)
					throw new Error('Server Drawer: modal navigation is unavailable')
				const [actions] = lookupModule(
					withProps<{ openCreateGuildModal(): void }>(
						'openCreateGuildModal',
					).and(
						withDependencies(
							withDependencies.partial([
								null,
								navigationId,
								withDependencies.relative(1),
							]),
						),
					),
				)
				if (!actions)
					throw new Error('Server Drawer: create server action is unavailable')
				actions.openCreateGuildModal()
			},

			openCreateDm(): void | false {
				const [navigation] = lookupModule(
					withProps<{
						getRootNavigationRef(): {
							current?: { navigate(route: string, params: object): void }
						}
					}>('getRootNavigationRef'),
				)
				const navigator = navigation?.getRootNavigationRef()?.current
				// Use the same nested route as Discord's Messages header, including on first use.
				return navigator
					? navigator.navigate('friends', {
							screen: 'new-message',
							params: { sourcePage: 'NEW_MESSAGE_COMPOSER' },
						})
					: false
			},
		}
	}

	function createGuildMenu(signal: AbortSignal, folder = false) {
		type GetItems = (id: string | number) => t.MenuItem[]
		let getItems: GetItems | undefined
		const listeners = new Set<() => void>()
		if (folder) {
			getItems = lookupModule(
				withProps<{ getGuildFolderMenuItems: GetItems }>(
					'getGuildFolderMenuItems',
				).and(withStoreDependencies('SortedGuildStore')),
			)[0]?.getGuildFolderMenuItems
			if (typeof getItems !== 'function')
				throw new Error('ServerDrawer: native folder menu is unavailable')
		} else {
			// Discord loads the guild menu builder with its native GuildsBar, which can render after the drawer.
			const unsubscribe = getModules(
				withName<GetItems>('getGuildsBarGuildMenuItems'),
				items => {
					getItems = items
					for (const listener of listeners) listener()
				},
			)
			signal.addEventListener('abort', unsubscribe)
		}
		const subscribe = (listener: () => void) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		}

		// Reuse native menu data across recycled cells, but retain separate anchors.
		const rawCache = new Map<string | number, { guildVersion: number; settingsVersion: number; folderVersion: number; builder: GetItems; items: t.MenuItem[] }>()
		const readMenu = (id: string | number, builder: GetItems) => {
			const guildVersion = GuildStore._version
			const settingsVersion = UserGuildSettingsStore._version
			const folderVersion = folder ? SortedGuildStore._version : 0
			if (![guildVersion, settingsVersion, folderVersion].every(Number.isFinite)) return builder(id)
			const previous = rawCache.get(id)
			if (previous && previous.builder === builder && previous.guildVersion === guildVersion &&
				previous.settingsVersion === settingsVersion && previous.folderVersion === folderVersion) return previous.items
			const items = builder(id)
			rawCache.delete(id)
			rawCache.set(id, { guildVersion, settingsVersion, folderVersion, builder, items })
			if (rawCache.size > 256) {
				const oldest = rawCache.keys().next().value
				if (oldest !== undefined) rawCache.delete(oldest)
			}
			return items
		}
		signal.addEventListener('abort', () => rawCache.clear(), { once: true })

		const wrap = (item: t.MenuItem): t.MenuItem => ({
			...item,
			async action() {
				try {
					await item.action()
				} catch (error) {
					reportActionFailure('complete this server action', error)
				}
			},
		})

		function NativeGuildMenu({
			guild,
			children,
			getItems,
		}: t.GuildMenuProps & { getItems: GetItems }) {
			// Discord stores folder IDs as numbers; guild snowflakes remain strings.
			const id = folder ? Number(guild.id) : guild.id

			// Build once per store notification and preserve unchanged menu wrappers.
			const menuCache = useRef<{ id: string | number; raw: t.MenuItem[]; wrapped: t.MenuItem[] } | undefined>(undefined)
			const items = FluxUtils!.useStateFromStores(
				folder ? [GuildStore, UserGuildSettingsStore, SortedGuildStore] : [GuildStore, UserGuildSettingsStore],
				() => {
					const raw = readMenu(id, getItems)
					const previous = menuCache.current
					if (previous && previous.id === id && previous.raw.length === raw.length &&
						previous.raw.every((item, index) => item.label === raw[index]?.label)) {
						previous.raw = raw
						return previous.wrapped
					}
					const entry = { id, raw, wrapped: [] as t.MenuItem[] }
					entry.wrapped = raw.map((item, index) => wrap({
						...item,
						action: () => {
							const current = getItems(id)
							const action = current[index]
							if (action?.label === item.label) return action.action()
							return current.find(candidate => candidate.label === item.label)?.action()
						},
					}))
					menuCache.current = entry
					return entry.wrapped
				},
				[guild.id],
			)
			useEffect(() => {
				focusMenus.add(items)
				const close = () => {
					if (contextMenu!.ContextMenuStore.getState().menu?.items === items)
						contextMenu!.hideContextMenu()
				}
				signal.addEventListener('abort', close)

				return () => {
					signal.removeEventListener('abort', close)
					close()
					focusMenus.delete(items)
				}
			}, [items])

			return (
				<ContextMenu
					items={items}
					title={guild.name}
					triggerOnLongPress
					disableGesture
				>
					{children}
				</ContextMenu>
			)
		}

		return function GuildMenu(props: t.GuildMenuProps) {
			const items = useSyncExternalStore(subscribe, () => getItems)
			return items ? (
				<NativeGuildMenu {...props} getItems={items} />
			) : (
				props.children()
			)
		}
	}

	function createServerDrawerSurface(
		controller: ReturnType<typeof createController>,
		signal: AbortSignal,
		jsonStorage: JsonStorage<t.ServerDrawerPreferences>,
	) {
		const GuildMenu = createGuildMenu(signal)
		const FolderMenu = createGuildMenu(signal, true)
		const { useSafeAreaInsets } = ReactNativeSafeAreaContext
		const [backPress] = lookupModule(
			withProps<{ useNavigatorBackPressHandler(handler: () => boolean): void }>(
				'useNavigatorBackPressHandler',
			),
		)
		if (!backPress)
			throw new Error('Server Drawer: native back handler is unavailable')
		const { useNavigatorBackPressHandler } = backPress
		const [gestures] = lookupModule(
			withProps<t.NativeGestureModule & t.NativeCarouselGestureModule>(
				'Gesture',
				'GestureDetector',
				'PanGestureHandler',
				'State',
			),
		)
		if (!gestures)
			throw new Error('Server Drawer: native gestures are unavailable')
		const { Gesture, GestureDetector, PanGestureHandler, State } = gestures
		const {
			touchSlop,
			AnimatedView,
			AnimatedPressable,
			useCarouselMotion,
			useDrawerMotion,
			usePageMotion,
			useFolderPageMotion,
			useFolderOverlayMotion,
			lightImpact,
		} = createDrawerMotion(Gesture)
		const { Image, Pressable, ScrollView, Text, View, TextInput } = Native
		const { DragTarget, usePreview } = createDragMotion(
			{ PanGestureHandler, State },
			LONG_PRESS_MS,
		)

		const DrawerCell = memo((props: t.DrawerCellProps) =>
			props.render.current(props),
		)

		function Badge({ state, compact }: t.BadgeProps) {
			const styles = useStyles()

			if (state.mentionCount)
				return (
					<View
						style={[
							styles.mentionBadge,
							{
								bottom: compact ? -3 : -4,
								minHeight: compact ? 18 : 20,
								minWidth: compact ? 18 : 20,
								right: compact ? -4 : -5,
							},
						]}
					>
						<Text
							style={{
								color: rawColors.WHITE,
								fontSize: compact ? 9 : 10,
								fontWeight: '800',
							}}
						>
							{state.mentionCount > 99 ? '99+' : state.mentionCount}
						</Text>
					</View>
				)

			return state.unread ? (
				<View
					style={[
						styles.unreadBadge,
						{
							bottom: compact ? -2 : -3,
							height: compact ? 13 : 14,
							right: compact ? -2 : -3,
							width: compact ? 13 : 14,
						},
					]}
				/>
			) : null
		}

		const AvatarReadyContext = createContext(false)
		const AvatarActivityContext = createContext(() => {})

		function AvatarPlayback({
			playbackKey,
			enabled,
			children,
			...props
		}: import('react').ComponentPropsWithRef<typeof View> & {
			playbackKey: string
			enabled: boolean
		}) {
			const [avatarReadyFor, setAvatarReadyFor] = useState<string>()
			const avatarTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
				undefined,
			)
			const avatarWork = useRef<{ cancel(): void } | undefined>(undefined)
			const avatarReady = useRef(false)
			const lastActivity = useRef(0)
			const enabledRef = useRef(enabled)
			enabledRef.current = enabled
			const cancelAvatarResume = () => {
				clearTimeout(avatarTimer.current)
				avatarTimer.current = undefined
				avatarWork.current?.cancel()
				avatarWork.current = undefined
			}
			const hideAvatars = () => {
				if (!avatarReady.current) return
				avatarReady.current = false
				setAvatarReadyFor(undefined)
			}
			const pauseAvatars = () => {
				cancelAvatarResume()
				hideAvatars()
			}
			const resumeAvatars = () => {
				if (!enabledRef.current) return
				lastActivity.current = Date.now()
				hideAvatars()
				avatarWork.current?.cancel()
				avatarWork.current = undefined
				if (avatarTimer.current !== undefined) return
				const checkIdle = () => {
					avatarTimer.current = undefined
					if (!enabledRef.current) return
					const remaining = 250 - (Date.now() - lastActivity.current)
					if (remaining > 0) {
						avatarTimer.current = setTimeout(checkIdle, remaining)
						return
					}
					avatarWork.current = Native.InteractionManager.runAfterInteractions(() => {
						avatarWork.current = undefined
						if (!enabledRef.current) return
						avatarReady.current = true
						setAvatarReadyFor(playbackKey)
					})
				}
				avatarTimer.current = setTimeout(checkIdle, 250)
			}
			useEffect(() => {
				pauseAvatars()
				if (enabled) resumeAvatars()
				return cancelAvatarResume
			}, [enabled, playbackKey])
			const handlers = useRef({ pauseAvatars, resumeAvatars })
			handlers.current = { pauseAvatars, resumeAvatars }
			const onScroll = useMemo(
				() => () => {
					handlers.current.resumeAvatars()
				},
				[],
			)
			return (
				<View
					{...props}
					onTouchStart={pauseAvatars}
					onTouchEnd={resumeAvatars}
					onTouchCancel={resumeAvatars}
				>
					<AvatarActivityContext.Provider value={onScroll}>
						<AvatarReadyContext.Provider
							value={enabled && avatarReadyFor === playbackKey}
						>
							{children}
						</AvatarReadyContext.Provider>
					</AvatarActivityContext.Provider>
				</View>
			)
		}

		function AnimatedArtwork(props: Native.ImageProps) {
			return useContext(AvatarReadyContext) ? <Image {...props} /> : null
		}

		const Artwork = memo(function Artwork({
			item,
			size,
			badged,
			compact,
			selected,
			animate,
		}: t.ArtworkProps) {
			const styles = useStyles()
			const background: string = useToken(semanticColors.BACKGROUND_BASE_LOWER)
			const foreground: string = useToken(semanticColors.TEXT_DEFAULT)
			const folderBackground: string = useToken(
				semanticColors.GUILD_FOLDER_BACKGROUND,
			)
			const folder = item.kind === 'folder'
			const uri = folder ? undefined : item.avatarUri
			const source = useMemo(
				() => (typeof uri === 'number' ? uri : { uri }),
				[uri],
			)
			const animatedUri =
				!folder && animate && item.animatedAvatarUri !== uri
					? item.animatedAvatarUri
					: undefined
			const animatedSource = useMemo(
				() => ({ uri: animatedUri }),
				[animatedUri],
			)
			const radius = !item.kind
				? size / 2
				: size >= 44
					? 16
					: folder
						? 9
						: Math.max(5, Math.round(size * 0.28))
			let fill = item.kind === 'guild' ? rawColors.BRAND_500 : background
			if (folder)
				fill =
					item.color === undefined
						? folderBackground
						: `#${item.color.toString(16).padStart(6, '0')}`

			return (
				<View
					style={{
						...CENTER,
						position: 'relative',
						height: size,
						width: size,
						borderRadius: radius,
						backgroundColor: uri ? undefined : fill,
					}}
				>
					{folder ? (
						item.children.slice(0, 4).map((guild, index) => (
							<View
								key={guild.id}
								style={{
									[index % 2 ? 'right' : 'left']: 6,
									[index < 2 ? 'top' : 'bottom']: 6,
									position: 'absolute',
								}}
							>
								<Artwork item={guild} size={Math.floor(size * 0.34)} />
							</View>
						))
					) : uri ? (
						<>
							<Image
								accessibilityIgnoresInvertColors
								resizeMode="cover"
								source={source}
								fadeDuration={0}
								style={{ borderRadius: radius, height: size, width: size }}
							/>
							{animatedUri && (
								<AnimatedArtwork
									accessibilityIgnoresInvertColors
									resizeMode="cover"
									source={animatedSource}
									fadeDuration={0}
									style={{
										position: 'absolute',
										borderRadius: radius,
										height: size,
										width: size,
									}}
								/>
							)}
						</>
					) : (
						<Text
							numberOfLines={1}
							style={{
								color: item.kind ? rawColors.WHITE : foreground,
								fontSize: Math.max(10, Math.round(size * 0.34)),
								fontWeight: '700',
							}}
						>
							{initials(item.name)}
						</Text>
					)}
					{selected ? (
						<View
							pointerEvents="none"
							style={[styles.compactSelection, { borderRadius: size / 3 + 3 }]}
						/>
					) : null}
					{badged ? <Badge state={item} compact={compact} /> : null}
				</View>
			)
		})

		// Match real cell geometry and text without mounting images, menus or gestures.
		function MeasurementCell({ item, layout, selected }: { item: t.DrawerItem; layout: t.DrawerLayout; selected: boolean }) {
			const styles = useStyles()
			const list = layout === 'list'
			const folder = item.kind === 'folder'
			return (
				<View pointerEvents="none" accessible={false} style={list ? styles.listItem : styles.gridItem}>
					<View style={list ? { width: ICON_SIZE, height: ICON_SIZE } : styles.selectionRing} />
					<Design.Text
						ellipsizeMode={list ? undefined : 'tail'}
						numberOfLines={1}
						variant={`${list ? 'text-md' : 'text-xs'}/${selected && !folder ? 'bold' : 'medium'}`}
						style={list ? { flex: 1 } : styles.gridLabel}
					>
						{item.name ?? 'Folder'}
					</Design.Text>
					{list && folder ? <View style={{ width: 22, height: 22 }} /> : null}
				</View>
			)
		}

		function Item({
			item,
			layout = 'grid',
			selectedId,
			dragging,
			feedback,
			onPress,
			menu,
			compactSize,
			previewWidth,
			animate,
		}: t.ItemProps) {
			const styles = useStyles()
			const PREVIEW_BACKGROUND = opaque(
				useToken(semanticColors.BACKGROUND_SECONDARY_ALT),
			)
			const merging = useSyncExternalStore(
				feedback?.subscribe ?? unsubscribed,
				() => !!feedback?.merging(item.id),
			)
			const touch = useRef<t.DragPoint | undefined>(undefined)
			const moved = useRef(false)
			const press = {
				onTouchStart: ({
					nativeEvent: event,
				}: Native.GestureResponderEvent) => {
					touch.current = { x: event.pageX, y: event.pageY }
					moved.current = false
				},
				onTouchMove: ({ nativeEvent: event }: Native.GestureResponderEvent) => {
					const start = touch.current
					if (!start || moved.current) return
					const dx = event.pageX - start.x
					const dy = event.pageY - start.y
					if (dx * dx + dy * dy > touchSlop * touchSlop) moved.current = true
				},
				onTouchCancel: () => {
					moved.current = false
				},
				onPress: () => {
					// A short swipe should not open whatever was under your finger.
					const activate = !moved.current
					moved.current = false
					if (activate) onPress?.()
				},
			}
			const foreground: string = useToken(semanticColors.TEXT_DEFAULT)
			const brand: string = useToken(semanticColors.TEXT_BRAND)
			const muted: string = useToken(semanticColors.TEXT_MUTED)
			const folder = item.kind === 'folder'
			const selected = !folder && item.id === selectedId
			const label = item.name ?? (compactSize ? 'Server folder' : 'Folder')
			const accessibilityLabel =
				label +
				(item.mentionCount > 0
					? `, ${item.mentionCount} mentions`
					: item.unread
						? ', unread'
						: '')
			const artwork = (
				<Artwork
					item={item}
					animate={animate}
					size={compactSize ?? ICON_SIZE}
					badged
					compact={!!compactSize}
					selected={!!compactSize && selected}
				/>
			)

			if (compactSize)
				return (
					<Pressable
						{...menu}
						{...press}
						accessibilityRole="button"
						accessibilityLabel={folder ? label : accessibilityLabel}
						accessibilityState={folder ? undefined : { selected }}
						accessibilityHint={
							folder ? undefined : 'Long press for server actions'
						}
						delayLongPress={folder ? undefined : LONG_PRESS_MS}
						style={{ height: compactSize, width: compactSize }}
					>
						{artwork}
					</Pressable>
				)

			const list = layout === 'list'
			const highlighted = selected || merging
			const content = (
				<>
					{list || previewWidth ? (
						artwork
					) : (
						<View
							style={[
								styles.selectionRing,
								{
									borderColor: highlighted ? brand : 'transparent',
									borderRadius: item.kind ? 20 : 31,
								},
							]}
						>
							{artwork}
						</View>
					)}
					<Design.Text
						ellipsizeMode={list ? undefined : 'tail'}
						numberOfLines={1}
						variant={`${list ? 'text-md' : 'text-xs'}/${selected || previewWidth ? 'bold' : 'medium'}`}
						style={[
							list ? { flex: 1 } : styles.gridLabel,
							{
								color: selected ? brand : foreground,
							},
							previewWidth && !list ? { width: 60 } : undefined,
						]}
					>
						{label}
					</Design.Text>
					{!previewWidth && list && folder ? (
						<Icon name="ChevronSmallRightIcon" color={muted} size={22} />
					) : null}
				</>
			)

			if (previewWidth)
				return (
					<View
						style={[
							styles.previewFrame,
							{ backgroundColor: PREVIEW_BACKGROUND },
							list
								? [styles.listPreview, { width: previewWidth }]
								: styles.gridPreview,
						]}
					>
						{content}
					</View>
				)

			return (
				<Pressable
					ref={menu?.ref}
					accessibilityActions={menu?.accessibilityActions}
					onAccessibilityAction={menu?.onAccessibilityAction}
					accessibilityLabel={accessibilityLabel}
					accessibilityRole="button"
					accessibilityState={{ selected }}
					cancelable={!dragging}
					delayLongPress={LONG_PRESS_MS}
					{...press}
					pressRetentionOffset={{
						bottom: 4096,
						left: 4096,
						right: 4096,
						top: 4096,
					}}
					style={[
						list ? styles.listItem : styles.gridItem,
						{ opacity: dragging ? 0.08 : 1 },
						list
							? { backgroundColor: highlighted ? `${brand}24` : 'transparent' }
							: undefined,
					]}
				>
					{content}
				</Pressable>
			)
		}

		function FolderTitle({ folder, style }: t.FolderTitleProps) {
			const styles = useStyles()
			const TEXT_DEFAULT: string = useToken(semanticColors.TEXT_DEFAULT)
			const [editing, setEditing] = useState<'idle' | 'editing' | 'error'>(
				'idle',
			)

			if (editing !== 'idle')
				return (
					<View style={style}>
						<TextInput
							accessibilityLabel="Folder name"
							autoFocus
							selectTextOnFocus
							maxLength={100}
							defaultValue={folder.name ?? ''}
							returnKeyType="done"
							style={styles.folderInput}
							onEndEditing={({ nativeEvent: { text } }) => {
								try {
									if (
										text.trim() !== (folder.name ?? '') &&
										controller.renameFolder(folder.id, text) === false
									)
										throw new Error('Folder is no longer available')
									setEditing('idle')
								} catch {
									setEditing('error')
								}
							}}
						/>
						{editing === 'error' ? (
							<Text style={{ color: TEXT_DEFAULT, fontSize: 12 }}>
								Could not rename folder. Try again.
							</Text>
						) : null}
					</View>
				)

			return (
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={`Rename folder: ${folder.name ?? 'Folder'}`}
					onPress={() => setEditing('editing')}
					style={style}
				>
					<Design.Text numberOfLines={1} variant="heading-lg/bold">
						{folder.name || 'Folder'}
					</Design.Text>
				</Pressable>
			)
		}

		function Tabs<Value extends string>({
			options,
			value,
			onChange,
			filter = false,
		}: t.TabsProps<Value>) {
			const items = useMemo(
				() => options.map(([id, label]) => ({ id, label })),
				[options],
			)
			const index = items.findIndex(item => item.id === value)
			const state = Design.useSegmentedControlState({
				items,
				pageWidth: 0,
				defaultIndex: index,
				onSetActiveIndex: next => {
					if (items[next].id !== value) onChange(items[next].id)
				},
			})
			useEffect(() => {
				state.setActiveIndex(index, false, true)
			}, [index])
			return (
				<View style={filter ? undefined : { flex: 1 }}>
					{filter ? (
						<Design.SegmentedControl state={state} />
					) : (
						<Design.Tabs state={state} />
					)}
				</View>
			)
		}

		function DockCarousel({
			nodes,
			size,
			slots,
			position,
			renderItem,
		}: {
			nodes: readonly t.DrawerNode[]
			size: number
			slots: number
			position: Native.Animated.Value
			renderItem: (node: t.DrawerNode) => import('react').ReactNode
		}) {
			const { MaskedView, LinearGradient } = useMemo(() => {
				const [MaskedView] = lookupModule(
					withName<
						import('react').ComponentType<
							Native.ViewProps & {
								maskElement: import('react').ReactElement
							}
						>
					>('MaskedView'),
					{ cached: false },
				)
				const [LinearGradient] = lookupModule(
					withName<
						import('react').ComponentType<
							Native.ViewProps & {
								colors: string[]
								locations: number[]
								start: { x: number; y: number }
								end: { x: number; y: number }
							}
						>
					>('LinearGradient'),
					{ cached: false },
				)
				return { MaskedView, LinearGradient }
			}, [])
			const step = size + DOCK_ITEM_GAP
			const edge = 12
			const width = slots * step - DOCK_ITEM_GAP + edge * 2
			// Leave one offscreen item on each side of the faded viewport.
			const items = useMemo(
				() => (nodes.length === slots + 1 ? [...nodes, ...nodes] : nodes),
				[nodes, slots],
			)
			const itemStyles = useMemo(
				() =>
					items.map((_, index) => {
						const translateX = Native.Animated.subtract(
							Native.Animated.modulo(
								Native.Animated.add(position, (index + 1) * step),
								items.length * step,
							),
							step,
						)
						return {
							position: 'absolute' as const,
							top: 6,
							left: edge,
							width: size,
							height: size,
							opacity: translateX.interpolate({
								inputRange: [-step, 0, (slots - 1) * step, slots * step],
								outputRange: [0, 1, 1, 0],
								extrapolate: 'clamp',
							}),
							transform: [{ translateX }],
						}
					}),
				[items.length, position, size, slots, step],
			)
			const viewportStyle = {
				width,
				height: size + 12,
				marginHorizontal: -edge,
				marginVertical: -6,
				overflow: 'hidden' as const,
			}
			const content = (
				<AnimatedView style={{ flex: 1 }}>
					{items.map((node, index) => (
						<AnimatedView key={`${index}:${node.id}`} style={itemStyles[index]}>
							{renderItem(node)}
						</AnimatedView>
					))}
				</AnimatedView>
			)
			// The edge mask is optional; item opacity still fades the clipped carousel.
			if (!MaskedView || !LinearGradient)
				return <View style={viewportStyle}>{content}</View>
			return (
				<MaskedView
					style={viewportStyle}
					maskElement={
						<LinearGradient
							colors={['transparent', 'black', 'black', 'transparent']}
							locations={[0, 8 / width, 1 - 8 / width, 1]}
							start={{ x: 0, y: 0 }}
							end={{ x: 1, y: 0 }}
							style={{ flex: 1 }}
						/>
					}
				>
					{content}
				</MaskedView>
			)
		}

		type ScrollGate = { active: boolean; dirty: boolean }
		function useDrawerData(scrollGate: import('react').RefObject<ScrollGate>, scrollEpoch: number) {
			const stored =
				jsonStorage.use(update => !('drawerSession' in update)) ??
				DefaultSettings
			const [softDockGestures] = useState(
				() => stored.softDockGestures ?? false,
			)
			const serverLayout: t.DrawerLayout =
				stored.layout === 'list' ? 'list' : 'grid'
			const layouts: Record<t.DrawerView, t.DrawerLayout> = {
				servers: serverLayout,
				dms:
					stored.dmLayout === 'list' || stored.dmLayout === 'grid'
						? stored.dmLayout
						: serverLayout,
			}
			const preferFriendNicknames = stored.preferFriendNicknames ?? true

			// Retain stable collection identities during motion; catch up on idle.
			const serverRef = useRef<readonly t.DrawerNode[] | undefined>(undefined)
			const dmRef = useRef<readonly t.DirectMessage[] | undefined>(undefined)
			const nodes = FluxUtils!.useStateFromStores(
				[GuildReadStateStore, GuildStore, SortedGuildStore],
				() => {
					if (signal.aborted) return EMPTY_SNAPSHOT.nodes
					if (scrollGate.current.active && serverRef.current) {
						scrollGate.current.dirty = true
						return serverRef.current
					}
					return (serverRef.current = controller.serverSnapshot())
				},
				[scrollEpoch],
			)
			const dmSnapshot = FluxUtils!.useStateFromStores(
				[ChannelStore, PrivateChannelSortStore, ReadStateStore, RelationshipStore, UserStore],
				() => {
					if (signal.aborted) return EMPTY_SNAPSHOT.directMessages
					if (scrollGate.current.active && dmRef.current) {
						scrollGate.current.dirty = true
						return dmRef.current
					}
					return (dmRef.current = controller.dmSnapshot())
				},
				[preferFriendNicknames, scrollEpoch],
			)
			const selectedGuildId = FluxUtils!.useStateFromStores(
				[SelectedGuildStore],
				() => signal.aborted ? undefined : SelectedGuildStore.getGuildId(),
				[],
			)
			const selectedPrivateChannelId = FluxUtils!.useStateFromStores(
				[SelectedChannelStore],
				() => signal.aborted ? undefined : SelectedChannelStore.getChannelId(),
				[],
			)

			const directMessages = useMemo(
				() => orderedDms(dmSnapshot, stored.dmOrder),
				[dmSnapshot, stored.dmOrder],
			)

			const directMessageBadge = useMemo(
				() =>
					directMessages.reduce<t.BadgeState>(
						(total, channel) => ({
							mentionCount: total.mentionCount + channel.mentionCount,
							unread: total.unread || channel.unread,
						}),
						{ mentionCount: 0, unread: false },
					),
				[directMessages],
			)

			return {
				nodes,
				selectedGuildId,
				selectedPrivateChannelId,
				layouts,
				directMessages,
				directMessageBadge,
				pullToMarkRead: stored.pullToMarkRead,
				softDockGestures,
				haptics: stored.haptics ?? false,
				carousel: stored.carousel ?? false,
				animateAvatars: stored.animateAvatars ?? false,
				focusBlur: stored.focusBlur ?? Native.Platform.OS !== 'android',
			}
		}

		function useReorder(directMessages: readonly t.DirectMessage[]) {
			const [, refresh] = useReducer(value => value + 1, 0)
			const reorder = useRef<t.ReorderState | undefined>(undefined)
			const mergeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
				undefined,
			)
			const moveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
				undefined,
			)
			const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
				undefined,
			)
			const listeners = useRef(new Set<() => void>())
			const messages = useRef(directMessages)
			messages.current = directMessages
			const dragIndices = useRef(new Map<string, number>())
			const exitTarget = useRef<Native.View | null>(null)

			useEffect(
				() => () => {
					clearTimeout(mergeTimer.current)
					clearTimeout(moveTimer.current)
					clearTimeout(settleTimer.current)
				},
				[],
			)
			const notify = () => {
				for (const listener of listeners.current) listener()
			}
			// Tiles subscribe to hover changes so the drawer only re-renders when a drag starts or ends.
			const [feedback] = useState<t.DragFeedback>(() => ({
				active: () => !!reorder.current,
				mergeReady: () => !!reorder.current?.mergeReady,
				merging: id => {
					const active = reorder.current
					return (
						!!active?.mergeReady &&
						active.merge !== undefined &&
						active.items[active.merge]?.id === id
					)
				},
				offset: id => {
					const active = reorder.current
					if (!active || active.from === active.target) return
					const index = dragIndices.current.get(id) ?? -1
					const { from, target, columns, columnStep, rowStep } = active
					if (index < 0 || index === from) return
					const slot =
						from < target && index > from && index <= target
							? index - 1
							: target < from && index >= target && index < from
								? index + 1
								: index
					if (slot === index) return

					return {
						x: ((slot % columns) - (index % columns)) * columnStep,
						y:
							(Math.floor(slot / columns) - Math.floor(index / columns)) *
							rowStep,
					}
				},
				subscribe: listener => {
					listeners.current.add(listener)
					return () => {
						listeners.current.delete(listener)
					}
				},
			}))
			const exitBounds = useRef<Native.LayoutRectangle | undefined>(undefined)

			const measureExit = () => {
				const target = exitTarget.current
				exitBounds.current = undefined
				// Gesture absoluteX/Y and measure pageX/Y share the screen coordinate space.
				target?.measure((_localX, _localY, width, height, x, y) => {
					if (exitTarget.current === target)
						exitBounds.current = { x, y, width, height }
				})
			}

			const begin = (
				source: t.DrawerItem,
				point: t.DragPoint,
				items: readonly t.DrawerItem[],
				geometry: t.ReorderGeometry,
				openMenu?: () => void,
			) => {
				const from = items.indexOf(source)
				if (from < 0) return
				dragIndices.current = new Map(items.map((item, index) => [item.id, index]))
				measureExit()
				clearTimeout(mergeTimer.current)
				clearTimeout(moveTimer.current)
				reorder.current = {
					...geometry,
					source,
					items,
					from,
					target: from,
					start: point,
					point,
					openMenu,
				}
				refresh()
			}

			const move = ({ x, y }: t.DragPoint) => {
				const active = reorder.current
				if (!active) return

				const { source, items, from, columns, columnStep, rowStep } = active
				const dx = x - active.start.x,
					dy = y - active.start.y
				const grid = active.layout === 'grid'

				active.point = { x, y }
				active.moved ||= Math.hypot(dx, dy) > 10

				const outside =
					source.kind === 'guild' &&
					!!source.folderId &&
					!!exitTarget.current &&
					hitsDropTarget(active.point, exitBounds.current)
				let changed = false
				if (outside !== !!active.outside) {
					active.outside = outside
					refresh()
				}
				if (outside && active.target !== from) {
					active.target = from
					changed = true
				}
				const { target } = active

				// Pointer position in slots of the original layout.
				const column = grid ? (from % columns) + dx / columnStep : 0
				const row = Math.floor(from / columns) + dy / rowStep
				const slot = clamp(
					Math.round(row) * columns + clamp(Math.round(column), 0, columns - 1),
					0,
					items.length - 1,
				)
				const offsetX = (column - (slot % columns)) * columnStep
				const offsetY = (row - Math.floor(slot / columns)) * rowStep
				const centered =
					Math.abs(offsetY) < (grid ? 22 : 20) &&
					(!grid || Math.abs(offsetX) < 22)
				// The item currently drawn in that slot, after neighbours made room at the target.
				const index =
					slot === target
						? undefined
						: from < target && slot >= from && slot < target
							? slot + 1
							: target < from && slot > target && slot <= from
								? slot - 1
								: slot
				const hovered = index === undefined ? undefined : items[index]

				// A tile's centre makes a folder and never moves away; its edges and the gaps reorder.
				const merge =
					!outside &&
					centered &&
					source.kind === 'guild' &&
					hovered?.kind &&
					(hovered.kind === 'folder'
						? source.folderId !== hovered.id
						: !source.folderId || source.folderId !== hovered.folderId)
						? index
						: undefined
				const next =
					outside || merge !== undefined || index === undefined
						? target
						: (grid ? offsetX : offsetY) < 0
							? index > from
								? index - 1
								: index
							: index > from
								? index
								: index + 1

				if (merge !== active.merge) {
					clearTimeout(mergeTimer.current)
					changed ||= !!active.mergeReady
					active.merge = merge
					active.mergeReady = false
					if (merge !== undefined)
						mergeTimer.current = setTimeout(() => {
							if (reorder.current !== active) return
							active.mergeReady = true
							notify()
						}, MERGE_DWELL_MS)
				}

				const pending = next === target ? undefined : next
				if (pending !== active.pending) {
					clearTimeout(moveTimer.current)
					active.pending = pending
					// Passing over a tile on the way somewhere else should not shuffle it.
					if (pending !== undefined)
						moveTimer.current = setTimeout(() => {
							if (reorder.current !== active) return
							active.target = pending
							active.pending = undefined
							notify()
						}, MOVE_DWELL_MS)
				}

				if (changed) notify()
			}

			const end = (committed: boolean) => {
				if (!reorder.current) return
				clearTimeout(mergeTimer.current)
				clearTimeout(moveTimer.current)
				reorder.current = undefined
				dragIndices.current.clear()
				refresh()
				if (!committed) return notify()
				// Shifted tiles reset as the list renders its new order; this only catches a rejected drop.
				clearTimeout(settleTimer.current)
				settleTimer.current = setTimeout(notify, 300)
			}

			const cancel = () => end(false)

			const finish = (showMenu = false) => {
				const active = reorder.current
				if (!active) return

				const { source, items, from, outside, moved, merge, mergeReady } =
					active
				const target = active.pending ?? active.target
				const into = mergeReady ? merge : undefined
				const exit = outside && source.kind === 'guild' && source.folderId
				const menu = showMenu && !moved
				end(!menu && (!!exit || into !== undefined || from !== target))
				if (menu) return active.openMenu?.()

				try {
					if (!source.kind) {
						const dmOrder = messages.current.map(item => item.id)
						const sourceIndex = dmOrder.indexOf(source.id),
							targetIndex = dmOrder.indexOf(items[target].id)
						if (from === target || sourceIndex < 0 || targetIndex < 0) return
						dmOrder.splice(targetIndex, 0, ...dmOrder.splice(sourceIndex, 1))
						jsonStorage.set({ dmOrder })
					} else {
						if (!exit && into === undefined && from === target) return
						if (
							controller.commitDrop(
								source.id,
								exit || items[into ?? target].id,
								exit ? 'exit' : into !== undefined ? 'merge' : 'move',
							) === false
						)
							throw new Error('Drop target is no longer available')
					}
				} catch (error) {
					reportActionFailure('move this item', error)
				}
			}

			return {
				reorder,
				exitTarget,
				measureExit,
				begin,
				finish,
				feedback,
				handlers: {
					onMove: move,
					onCancel: cancel,
					onDrop: (point: t.DragPoint) => {
						move(point)
						finish(true)
					},
				},
			}
		}

		function FolderOverlay({
			folder,
			width,
			height,
			closeFolder,
			renderItem,
			gesture,
			closing,
			backdropStyle,
			panelStyle,
		}: t.FolderOverlayProps) {
			const onScroll = useContext(AvatarActivityContext)
			const styles = useStyles()
			const TEXT_DEFAULT: string = useToken(semanticColors.TEXT_DEFAULT)
			const TEXT_MUTED: string = useToken(semanticColors.TEXT_MUTED)
			const FOLDER_BACKGROUND = opaque(
				useToken(semanticColors.BACKGROUND_SECONDARY_ALT),
			)
			const [folderPage, setFolderPage] = useState(0)
			const folderPager = useRef<Native.ScrollView | null>(null)

			const folderHeight = clamp(height - 64, 240, 360)
			const pageSize = 3 * Math.max(1, Math.floor((folderHeight - 78) / 90))
			const pages = Array.from(
				{ length: Math.ceil(folder.children.length / pageSize) },
				(_, index) =>
					folder.children.slice(index * pageSize, (index + 1) * pageSize),
			)
			const folderSize = clamp(width - 32, 240, 320)

			useEffect(() => {
				if (closing) return
				// A retained folder can reopen with an offset beyond its current pages.
				setFolderPage(0)
				folderPager.current?.scrollTo({ x: 0, y: 0, animated: false })
			}, [closing, folderSize, pageSize, pages.length])

			return (
				<GestureDetector gesture={gesture}>
					<AnimatedPressable
						accessibilityLabel="Close server folder"
						accessibilityRole="button"
						collapsable={false}
						pointerEvents={closing ? 'none' : 'auto'}
						onAccessibilityEscape={closeFolder}
						onPress={closeFolder}
						style={[
							styles.folderBackdrop,
							backdropStyle,
							{ backgroundColor: 'rgba(0, 0, 0, 0.82)' },
						]}
					>
						<AnimatedPressable
							accessibilityLabel={folder.name ?? 'Unnamed folder'}
							onPress={event => event.stopPropagation()}
							accessibilityRole="summary"
							style={[
								styles.folderPanel,
								{ backgroundColor: FOLDER_BACKGROUND },
								FLOATING_FOLDER_STYLE,
								panelStyle,
								{ height: folderHeight, width: folderSize },
							]}
						>
							<ScrollView
								horizontal
								pagingEnabled
								removeClippedSubviews={false}
								ref={folderPager}
								showsHorizontalScrollIndicator={false}
								onScroll={onScroll}
								scrollEventThrottle={32}
								style={{ height: folderHeight, width: folderSize }}
								onMomentumScrollEnd={(
									event: Native.NativeSyntheticEvent<Native.NativeScrollEvent>,
								) =>
									setFolderPage(
										clamp(
											Math.round(
												event.nativeEvent.contentOffset.x / folderSize,
											),
											0,
											Math.max(0, pages.length - 1),
										),
									)
								}
							>
								{pages.map((page, pageIndex) => (
									<View
										key={`folder-page-${pageIndex}`}
										style={[
											styles.folderPage,
											{ height: folderHeight, width: folderSize },
										]}
									>
										{page.map(renderItem)}
									</View>
								))}
							</ScrollView>
							<FolderTitle
								key={folder.id}
								folder={folder}
								style={styles.folderHeading}
							/>
							{pages.length > 1 ? (
								<View pointerEvents="box-none" style={styles.pageDots}>
									{pages.map((_page, index) => (
										<Pressable
											key={`folder-dot-${index}`}
											accessibilityRole="button"
											accessibilityLabel={`Folder page ${index + 1}`}
											accessibilityState={{ selected: index === folderPage }}
											onPress={() => {
												setFolderPage(index)
												folderPager.current?.scrollTo({
													animated: true,
													x: index * folderSize,
													y: 0,
												})
											}}
											style={[
												styles.pageDot,
												{
													backgroundColor:
														index === folderPage ? TEXT_DEFAULT : TEXT_MUTED,
												},
											]}
										/>
									))}
								</View>
							) : null}
						</AnimatedPressable>
					</AnimatedPressable>
				</GestureDetector>
			)
		}

		function CompactFocus({
			children,
			onHold,
		}: {
			children: (hold: () => void) => import('react').ReactNode
			onHold(bounds: Native.LayoutRectangle): void
		}) {
			const anchor = useRef<Native.View>(null)
			return (
				<View ref={anchor} collapsable={false}>
					{children(() =>
						anchor.current?.measureInWindow((x, y, width, height) =>
							onHold({ x, y, width, height }),
						),
					)}
				</View>
			)
		}

		function RememberedList({
			offset,
			save,
			...props
		}: import('@shopify/flash-list').FlashListProps<t.DrawerItem> & {
			offset: number
			save(): void
		}) {
			const onScroll = useContext(AvatarActivityContext)
			const list =
				useRef<import('@shopify/flash-list').FlashListRef<t.DrawerItem>>(null)
			const initialOffset = useRef(offset)
			const loaded = useRef(false)
			return (
				<FlashList
					{...props}
					ref={list}
					onLoad={() => {
						list.current?.scrollToOffset({
							offset: initialOffset.current,
							animated: false,
						})
						loaded.current = true
					}}
					onScroll={event => {
						if (loaded.current) {
							onScroll()
							props.onScroll?.(event)
						}
					}}
					onScrollEndDrag={save}
					onMomentumScrollEnd={save}
				/>
			)
		}

		type FocusState = {
			item: t.DrawerItem
			bounds: Native.LayoutRectangle
			compactSize?: number
			layout: t.DrawerLayout
		}
		function createFocusState() {
			let current: FocusState | undefined
			const listeners = new Set<() => void>()
			return {
				get: () => current,
				set(next: FocusState | undefined) {
					if (current === next) return
					current = next
					for (const listener of listeners) listener()
				},
				subscribe(listener: () => void) {
					listeners.add(listener)
					return () => { listeners.delete(listener) }
				},
			}
		}
		type FocusStore = ReturnType<typeof createFocusState>

		function FocusBackground({ store, blur, children }: { store: FocusStore; blur: boolean; children: import('react').ReactNode }) {
			const focused = useSyncExternalStore(store.subscribe, () => blur && !!store.get())
			return (
				<View pointerEvents="box-none" style={[Native.StyleSheet.absoluteFill, focused && { filter: [{ blur: 12 }] }]}>
					{children}
				</View>
			)
		}

		function FocusLayer({ store, blur, onFocusChange, selectedGuildId, selectedPrivateChannelId }: {
			store: FocusStore
			blur: boolean
			onFocusChange: (focused: boolean) => void
			selectedGuildId?: string
			selectedPrivateChannelId?: string
		}) {
			const focus = useSyncExternalStore(store.subscribe, store.get)
			const fullBlur = blur && !!focus
			useEffect(() => { onFocusChange(fullBlur) }, [fullBlur, onFocusChange])
			useEffect(() => () => onFocusChange(false), [onFocusChange])
			if (!focus) return null
			return (
				<>
					<View pointerEvents="none" style={[Native.StyleSheet.absoluteFill, { backgroundColor: blur ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.60)' }]} />
					<View pointerEvents="none" style={{ position: 'absolute', left: focus.bounds.x, top: focus.bounds.y, width: focus.bounds.width, height: focus.bounds.height }}>
						<Item item={focus.item} layout={focus.layout} compactSize={focus.compactSize}
							selectedId={focus.item.kind ? selectedGuildId : selectedPrivateChannelId} animate={false} />
					</View>
				</>
			)
		}

		function DrawerSurface({
			bottomInset,
			onWidthChange,
			onFocusChange,
		}: t.ServerDrawerSurfaceProps) {
			const root = useRef<Native.View>(null)
			const focusGeneration = useRef(0)
			useEffect(
				() => () => {
					focusGeneration.current++
				},
				[],
			)
			const [focusStore] = useState(createFocusState)
			const setFocus = focusStore.set
			useEffect(
				() =>
					contextMenu!.ContextMenuStore.subscribe(() => {
						if (!contextMenu!.ContextMenuStore.getState().menu)
							setFocus(undefined)
					}),
				[],
			)

			const styles = useStyles()
			const TEXT_MUTED: string = useToken(semanticColors.TEXT_MUTED)
			const TEXT_DEFAULT: string = useToken(semanticColors.TEXT_DEFAULT)
			const TEXT_BRAND: string = useToken(semanticColors.TEXT_BRAND)
			const SURFACE = opaque(useToken(semanticColors.BACKGROUND_BASE_LOWEST))
			const session = useRef({
				view: jsonStorage.cache?.drawerSession?.view ?? 'servers',
				folderId: jsonStorage.cache?.drawerSession?.folderId ?? null,
				offsets: { ...jsonStorage.cache?.drawerSession?.offsets },
			})
			const saveSession = () => {
				void jsonStorage.set({
					drawerSession: {
						...session.current,
						offsets: { ...session.current.offsets },
					},
				})
			}
			const [ui, setUiState] = useState<t.DrawerState>({
				expanded: false,
				view: session.current.view,
				folderId: session.current.folderId ?? undefined,
				retainedFolderId: session.current.folderId ?? undefined,
				filter: 'all',
				query: '',
			})
			const setUi = (next: Partial<t.DrawerState>) => {
				if (next.view) session.current.view = next.view
				if ('folderId' in next) session.current.folderId = next.folderId ?? null
				if ('view' in next || 'folderId' in next)
					saveSession()
				setUiState(previous => ({ ...previous, ...next }))
			}
			const { expanded, view, filter, query, folderId, folderOverlayId } = ui
			const closeFolder = () => setUi({ folderOverlayId: undefined })
			const changeFolder = (folderId?: string) =>
				startTransition(() =>
					setUi({
						folderId,
						...(folderId ? { retainedFolderId: folderId } : {}),
					}),
				)

			const [{ height: viewportHeight, width: viewportWidth }, setViewport] =
				useState<Pick<Native.LayoutRectangle, 'width' | 'height'>>(() =>
					Native.Dimensions.get('window'),
				)

			const [listAtTop, setListAtTop] = useState(true)
			const listAtTopRef = useRef(true)
			const updateListAtTop = (next: boolean) => {
				if (listAtTopRef.current === next) return
				listAtTopRef.current = next
				setListAtTop(next)
			}
			const scrollGate = useRef<ScrollGate>({ active: false, dirty: false })
			const lastScroll = useRef(0)
			const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
			const [scrollEpoch, refreshAfterScroll] = useReducer(value => value + 1, 0)
			const finishScroll = () => {
				clearTimeout(idleTimer.current)
				idleTimer.current = undefined
				scrollGate.current.active = false
				if (scrollGate.current.dirty) {
					scrollGate.current.dirty = false
					if (!signal.aborted) refreshAfterScroll()
				}
			}
			const noteScroll = () => {
				scrollGate.current.active = true
				lastScroll.current = Date.now()
				if (idleTimer.current !== undefined) return
				const check = () => {
					const remaining = 150 - (Date.now() - lastScroll.current)
					if (remaining > 0) idleTimer.current = setTimeout(check, remaining)
					else finishScroll()
				}
				idleTimer.current = setTimeout(check, 150)
			}
			useEffect(() => () => {
				clearTimeout(idleTimer.current)
				scrollGate.current.active = false
			}, [])
			useEffect(() => { if (!expanded) finishScroll() }, [expanded])
			const data = useDrawerData(scrollGate, scrollEpoch)
			const [foreground, setForeground] = useState(
				Native.AppState.currentState === 'active',
			)

			const playbackKey = `${expanded}:${view}:${folderId}:${folderOverlayId}:${foreground}`

			useEffect(() => {
				const subscription = Native.AppState.addEventListener(
					'change',
					state => {
						if (state !== 'active') saveSession()
						setForeground(state === 'active')
					},
				)

				return () => {
					subscription.remove()
					saveSession()
				}
			}, [])

			const {
				dockSpecs,
				drawerHeight,
				panelLeft,
				grid,
				columns,
				columnStep,
				previewWidth,
			} = getDrawerGeometry(
				viewportWidth,
				viewportHeight - bottomInset - useSafeAreaInsets().top,
				data.layouts[view],
			)

			const carousel = useCarouselMotion(
				State,
				dockSpecs.itemSize + DOCK_ITEM_GAP,
			)

			const folderMotion = useFolderOverlayMotion(folderOverlayId)
			const folderPageStyle = useFolderPageMotion(folderId, () => {
				setUiState(previous => previous.folderId || !previous.retainedFolderId ? previous : { ...previous, retainedFolderId: undefined })
			})
			const drawerFolder = data.nodes.find(
				(node): node is t.DrawerFolder =>
					node.kind === 'folder' && node.id === folderId,
			)
			const retainedFolder = data.nodes.find(
				(node): node is t.DrawerFolder =>
					node.kind === 'folder' && node.id === ui.retainedFolderId,
			)
			const overlayFolder = data.nodes.find(
				(node): node is t.DrawerFolder =>
					node.kind === 'folder' && node.id === folderMotion.folderId,
			)
			const serverQuery = view === 'servers' ? query : ''
			const dmQuery = view === 'dms' ? query : ''
			const rootItems = useMemo(
				() => filteredItems(data.nodes, filter, serverQuery),
				[data.nodes, filter, serverQuery],
			)
			const folderSource = retainedFolder?.children
			const folderItems = useMemo(
				() => folderSource ? filteredItems(folderSource, filter, serverQuery) : [],
				[folderSource, filter, serverQuery],
			)
			const dmItems = useMemo(
				() => filteredItems(data.directMessages, filter, dmQuery),
				[data.directMessages, filter, dmQuery],
			)
			const visible = view === 'dms' ? dmItems : drawerFolder ? folderItems : rootItems
			const drag = useReorder(data.directMessages)
			const preview = usePreview(previewWidth, grid, drag.feedback)
			const active = drag.reorder.current
			const markAllRead = () => {
				if (
					signal.aborted ||
					!(jsonStorage.cache ?? DefaultSettings).pullToMarkRead
				)
					return
				try {
					controller.markAllRead()
				} catch (error) {
					reportActionFailure('mark all as read', error)
				}
			}
			const resize = useDrawerMotion(
				expanded,
				dockSpecs.dockHeight - DOCK_REST_OFFSET,
				drawerHeight,
				dockSpecs.dockHeight,
				drawerHeight + YOU_BAR_JOIN_DEPTH,
				data.softDockGestures,
				data.haptics,
				listAtTop,
				!!active,
				setDrawerOpen,
				data.pullToMarkRead && !folderOverlayId ? markAllRead : undefined,
			)

			useEffect(() => {
				if (folderId && !drawerFolder) setUi({ folderId: undefined })
				if (folderOverlayId && !overlayFolder)
					setUi({ folderOverlayId: undefined })
			}, [drawerFolder, folderId, folderOverlayId, overlayFolder])

			useEffect(() => {
				updateListAtTop(
					(session.current.offsets[
						view === 'servers' && folderId ? `folder:${folderId}` : view
					] ?? 0) <= 0,
				)
			}, [view, filter, folderId, data.layouts[view], query])

			// Discord owns focus, current-callback tracking and subscription cleanup.
			useNavigatorBackPressHandler(() => {
				if (signal.aborted || (!expanded && !folderOverlayId)) return false
				if (folderOverlayId) closeFolder()
				else if (view === 'servers' && folderId) changeFolder()
				else setDrawerOpen(false, false)

				return true
			})

			function setDrawerOpen(open: boolean, reset = true) {
				setUi({
					expanded: open,
					...(!open && reset ? { query: '' } : {}),
				})
			}

			const open = (
				operation: string,
				action: () => void | boolean,
				close = true,
			) => {
				try {
					if (action() !== false && close) setDrawerOpen(false)
				} catch (error) {
					reportActionFailure(operation, error)
				}
			}

			const selectItem = (item: t.DrawerGuild | t.DirectMessage) => {
				if (item.kind) closeFolder()
				open(
					'open this item',
					() =>
						item.kind
							? controller.selectGuild(item.id)
							: controller.selectPrivateChannel(item.id),
					expanded,
				)
			}

			const selectItemRef = useRef(selectItem)
			selectItemRef.current = selectItem

			function changeView(next: t.DrawerView, open = false): void {
				if (view === next && !open) return
				drag.finish()
				setUi({
					folderOverlayId: undefined,
					query: '',
					view: next,
					...(open ? { filter: 'all' } : {}),
				})
				if (open) setDrawerOpen(true)
			}

			const cellActions = useRef({
				press: (_item: t.DrawerItem, _compact?: number) => {},
				start: (_item: t.DrawerItem, _inFolder: boolean, _layout: t.DrawerLayout, _point: t.DragPoint, _menu?: t.NativeMenuAnchor) => {},
				cancel: () => {},
				haptics: false,
			})
			cellActions.current = {
				press: (item, compact) => {
					if (item.kind !== 'folder') return selectItemRef.current(item)
					if (compact) changeView('servers', true)
					changeFolder(item.id)
				},
				start: (item, inFolder, layout, point, menu) => {
					const items = inFolder ? overlayFolder?.children : visible
					const current = items?.find(candidate => candidate.id === item.id)
					if (!items || !current) return
					focusGeneration.current++
					contextMenu!.hideContextMenu()
					setFocus(undefined)
					drag.begin(current, point, items, {
						columns: inFolder ? 3 : columns,
						columnStep: inFolder ? ITEM_WIDTH + 8 : columnStep,
						layout: inFolder ? 'grid' : layout,
						rowStep: inFolder ? 90 : grid ? 82 + ITEM_GAP : 72,
					}, menu?.onLongPress)
				},
				cancel: () => {
					focusGeneration.current++
					contextMenu!.hideContextMenu()
					setFocus(undefined)
					drag.handlers.onCancel()
				},
				haptics: data.haptics,
			}
			const renderCell = ({
				item, inFolder, compactSize, animate, layout, selected, dragging,
			}: t.DrawerCellProps) => {
				const render = (menu?: t.NativeMenuAnchor) => {
					const showFocus = (bounds: Native.LayoutRectangle) => {
						if (!menu?.onLongPress) return
						const generation = ++focusGeneration.current
						root.current?.measureInWindow((x, y) => {
							if (signal.aborted || generation !== focusGeneration.current)
								return
							setFocus({
								item,
								compactSize,
								bounds: { ...bounds, x: bounds.x - x, y: bounds.y - y },
								layout: inFolder ? 'grid' : layout,
							})
							menu.onLongPress?.()
							if (cellActions.current.haptics) lightImpact()
						})
					}
					const content = (
						<Item
							item={item}
							menu={menu}
							animate={animate}
							compactSize={compactSize}
							layout={inFolder ? 'grid' : layout}
							dragging={dragging}
							feedback={compactSize ? undefined : drag.feedback}
							selectedId={selected ? item.id : undefined}
								onPress={() => cellActions.current.press(item, compactSize)}
						/>
					)

					return compactSize ? (
						<CompactFocus onHold={showFocus}>
							{onLongPress =>
								cloneElement(content, {
									menu: menu ? { ...menu, onLongPress } : undefined,
								})
							}
						</CompactFocus>
					) : (
						<DragTarget
							id={item.id}
							preview={preview}
							feedback={drag.feedback}
							{...drag.handlers}
							onHold={showFocus}
							onCancel={() => cellActions.current.cancel()}
								onStart={point => cellActions.current.start(item, inFolder, layout, point, menu)}
						>
							{content}
						</DragTarget>
					)
				}

				const Menu = item.kind === 'folder' ? FolderMenu : GuildMenu
				const key = compactSize || inFolder ? item.id : undefined
				return item.kind ? (
					<Menu key={key} guild={item}>
						{render}
					</Menu>
				) : (
					<Fragment key={key}>{render()}</Fragment>
				)
			}

			const cellRenderer = useRef(renderCell)
			cellRenderer.current = renderCell
			const renderItem = (
				item: t.DrawerItem,
				inFolder = false,
				compactSize?: number,
				page: t.DrawerView = view,
				visiblePage = true,
			) => {
				const animated =
					item.kind !== 'folder' &&
					!!item.animatedAvatarUri &&
					item.animatedAvatarUri !== item.avatarUri

				return (
					<DrawerCell
						key={compactSize || inFolder ? item.id : undefined}
						render={cellRenderer}
						item={item}
						inFolder={inFolder}
						compactSize={compactSize}
						animate={
							animated &&
							visiblePage &&
							!compactSize &&
							data.animateAvatars && (inFolder || page === view)
						}
						layout={data.layouts[page]}
						width={viewportWidth}
						selected={
							item.id ===
							(item.kind ? data.selectedGuildId : data.selectedPrivateChannelId)
						}
						dragging={active?.source.id === item.id}
					/>
				)
			}

			const pageWidth = dockSpecs.dockWidth
			const pages = usePageMotion(
				view,
				pageWidth,
				expanded && !active && !folderOverlayId,
				changeView,
			)

			const renderPage = (page: t.DrawerView) => {
				const servers = page === 'servers'
				// Each page keeps its own layout; drag geometry above follows the visible page.
				const { grid, columns, columnOffset } = getDrawerGeometry(
					viewportWidth,
					viewportHeight,
					data.layouts[page],
				)
				const viewLabel = servers ? 'servers' : 'direct messages'
				const folders =
					servers && retainedFolder ? [undefined, retainedFolder] : [undefined]

				return (
					<AnimatedView
						key={page}
						style={{ width: pageWidth, height: '100%' }}
						accessibilityElementsHidden={page !== view}
						importantForAccessibility={
							page === view ? 'auto' : 'no-hide-descendants'
						}
					>
						<View style={styles.searchRow}>
							<SearchInput
								placeholder={`Search ${viewLabel}`}
								value={query}
								onChange={value => setUi({ query: value })}
								returnKeyType="search"
							/>
							<Tabs<'all' | 'unread'>
								filter
								value={filter}
								onChange={value => setUi({ filter: value })}
								options={FILTER_OPTIONS}
							/>
						</View>
						<View style={{ flex: 1 }}>
							{folders.map(folder => {
								const scrollKey = folder ? `folder:${folder.id}` : page
								const hidden = folder
									? folder.id !== folderId
									: servers && !!drawerFolder
								const items = servers ? (folder ? folderItems : rootItems) : dmItems

								const motion = servers
									? folderPageStyle[folder ? 'folderStyle' : 'rootStyle']
									: undefined

								return (
									<AnimatedView
										key={folder?.id ?? 'root'}
										pointerEvents={hidden ? 'none' : 'auto'}
										accessibilityElementsHidden={hidden}
										importantForAccessibility={
											hidden ? 'no-hide-descendants' : 'auto'
										}
										style={[Native.StyleSheet.absoluteFill, motion]}
									>
										<RememberedList
											offset={session.current.offsets[scrollKey] ?? 0}
											save={saveSession}
											data={items}
											numColumns={columns}
											ListEmptyComponent={
												<View style={styles.emptyContainer}>
													<Design.Text
														variant="text-md/semibold"
														style={{ textAlign: 'center' }}
													>
														{query.trim()
															? `No ${viewLabel} match your search`
															: filter === 'unread'
																? "You're all caught up"
																: `No ${viewLabel} to show`}
													</Design.Text>
												</View>
											}
											contentContainerStyle={{
												paddingBottom: 40,
												paddingHorizontal: grid ? SIDE_PADDING : 10,
												paddingTop: grid ? 14 : 10,
											}}
											key={`${page}-${data.layouts[page]}-${columns}`}
											maintainVisibleContentPosition={{ disabled: true }}
											getItemType={(item: t.DrawerItem) => item.kind ?? 'dm'}
											keyExtractor={(item: t.DrawerItem) =>
												`${page}:${item.id}`
											}
											onScroll={({
												nativeEvent: { contentOffset },
											}: Native.NativeSyntheticEvent<Native.NativeScrollEvent>) => {
												if (hidden || page !== view || !expanded) return
												noteScroll()
												if (!query && filter === 'all')
													session.current.offsets[scrollKey] = Math.max(
														0,
														contentOffset.y,
													)
												const atTop = contentOffset.y <= 0
												updateListAtTop(atTop)
											}}
											renderItem={({
												item,
												index,
												target,
											}: Pick<Native.ListRenderItemInfo<t.DrawerItem>, 'item' | 'index'> & { target?: string }) => (
												<View
													style={{
														marginLeft: (index % columns) * columnOffset,
														width: grid ? ITEM_WIDTH : '100%',
														paddingBottom:
															Math.floor(index / columns) <
															Math.floor((items.length - 1) / columns)
																? grid
																	? ITEM_GAP
																	: 4
																: 0,
													}}
												>
													{target === 'Measurement' ? (
														<MeasurementCell item={item} layout={data.layouts[page]} selected={item.id === (item.kind ? data.selectedGuildId : data.selectedPrivateChannelId)} />
														) : renderItem(item, false, undefined, page, !hidden)}
												</View>
											)}
											scrollEventThrottle={16}
											drawDistance={400}
											scrollEnabled={!active}
											showsVerticalScrollIndicator={false}
											style={{ flex: 1 }}
										/>
									</AnimatedView>
								)
							})}
						</View>
					</AnimatedView>
				)
			}

			return signal.aborted ? null : (
				<AvatarPlayback
					playbackKey={playbackKey}
					enabled={
						data.animateAvatars && foreground && (expanded || !!folderOverlayId)
					}
					ref={root}
					collapsable={false}
					onLayout={({ nativeEvent: { layout } }: Native.LayoutChangeEvent) => {
						if (layout.width > 0 && layout.height > 0)
							setViewport(previous =>
								previous.width === layout.width &&
								previous.height === layout.height
									? previous
									: layout,
							)
						if (layout.width > 0) onWidthChange(layout.width)
					}}
					pointerEvents="box-none"
					style={styles.drawerBackdrop}
				>
					<FocusBackground store={focusStore} blur={data.focusBlur}>
						{overlayFolder && (
							<FolderOverlay
								key={overlayFolder.id}
								folder={overlayFolder}
								width={viewportWidth}
								height={viewportHeight - bottomInset}
								closeFolder={closeFolder}
								renderItem={guild => renderItem(guild, true)}
								gesture={resize.overlayGesture}
								closing={!folderOverlayId}
								backdropStyle={folderMotion.backdropStyle}
								panelStyle={folderMotion.panelStyle}
							/>
						)}
						<View
							pointerEvents="box-none"
							style={{
								position: 'absolute',
								overflow: 'hidden',
								bottom: bottomInset - YOU_BAR_JOIN_DEPTH,
								height: viewportHeight - bottomInset + YOU_BAR_JOIN_DEPTH,
								left: panelLeft,
								width: dockSpecs.dockWidth,
							}}
						>
							<GestureDetector gesture={resize.gesture}>
								<AnimatedView
									collapsable={false}
									accessibilityLabel={
										expanded
											? view === 'servers'
												? 'All servers drawer'
												: 'Direct messages drawer'
											: 'Server dock'
									}
									accessibilityViewIsModal={expanded}
									importantForAccessibility={expanded ? 'yes' : 'auto'}
									style={[
										styles.drawerPanel,
										{ backgroundColor: SURFACE },
										FLOATING_PANEL_STYLE,
										{
											bottom: 0,
											height: drawerHeight + YOU_BAR_JOIN_DEPTH,
											width: dockSpecs.dockWidth,
										},
										resize.panelStyle,
									]}
								>
									<View style={{ height: drawerHeight, overflow: 'hidden' }}>
										<Pressable
											accessibilityRole="button"
											accessibilityState={{ expanded: expanded }}
											accessibilityActions={[
												{
													label: expanded ? 'Collapse' : 'Expand',
													name: 'activate',
												},
											]}
											accessibilityLabel={
												expanded
													? 'Collapse server drawer'
													: 'Expand server drawer'
											}
											hitSlop={{ bottom: 14, left: 14, right: 14, top: 14 }}
											onAccessibilityAction={() => setDrawerOpen(!expanded)}
											onPress={() => setDrawerOpen(!expanded)}
											style={styles.handle}
										>
											<View style={styles.handleBar} />
										</Pressable>
										<AnimatedView
											pointerEvents={expanded ? 'none' : 'auto'}
											accessibilityElementsHidden={expanded}
											importantForAccessibility={
												expanded ? 'no-hide-descendants' : 'auto'
											}
											style={[
												styles.compactFace,
												{ backgroundColor: SURFACE },
												resize.compactStyle,
											]}
										>
											<PanGestureHandler
												enabled={
													data.carousel &&
													data.nodes.length > dockSpecs.itemCountNoExtras &&
													!expanded &&
													!active &&
													!folderOverlayId
												}
												activeOffsetX={[-touchSlop, touchSlop]}
												failOffsetY={[-touchSlop, touchSlop]}
												maxPointers={1}
												shouldCancelWhenOutside={false}
												onGestureEvent={carousel.onGestureEvent}
												onHandlerStateChange={carousel.onHandlerStateChange}
											>
												<AnimatedView
													style={[
														styles.dockRow,
														{ height: dockSpecs.itemSize },
													]}
												>
													{data.carousel &&
													data.nodes.length > dockSpecs.itemCountNoExtras ? (
														<DockCarousel
															nodes={data.nodes}
															size={dockSpecs.itemSize}
															slots={dockSpecs.itemCountNoExtras}
															position={carousel.position}
															renderItem={node =>
																renderItem(node, false, dockSpecs.itemSize)
															}
														/>
													) : (
														Array.from(
															{ length: dockSpecs.itemCountNoExtras },
															(_, index) => {
																const node = data.nodes[index]
																if (
																	!node ||
																	(node.kind === 'folder' &&
																		!node.children.length)
																)
																	return (
																		<View
																			key={`spacer-${index}`}
																			accessibilityElementsHidden
																			importantForAccessibility="no-hide-descendants"
																			style={{
																				height: dockSpecs.itemSize,
																				opacity: 0,
																				width: dockSpecs.itemSize,
																			}}
																		/>
																	)

																return renderItem(
																	node,
																	false,
																	dockSpecs.itemSize,
																)
															},
														)
													)}
													<View
														style={[
															styles.dockDivider,
															{ height: Math.round(dockSpecs.itemSize * 0.7) },
														]}
													/>
													<Pressable
														accessibilityRole="button"
														onPress={() => changeView('dms', true)}
														accessibilityLabel={`Direct Messages${
															data.directMessageBadge.mentionCount > 0
																? `, ${data.directMessageBadge.mentionCount} mentions`
																: data.directMessageBadge.unread
																	? ', unread'
																	: ''
														}`}
														style={[
															styles.dmButton,
															{
																height: dockSpecs.itemSize,
																width: dockSpecs.itemSize,
															},
														]}
													>
														<Icon name="ChatIcon" color={TEXT_DEFAULT} />
														<Badge state={data.directMessageBadge} compact />
													</Pressable>
													<Icon
														label="View all servers"
														onPress={() => setDrawerOpen(true)}
														name="GridSquareIcon"
														color={TEXT_DEFAULT}
														buttonSize={dockSpecs.itemSize}
														size={
															Math.max(
																10,
																Math.floor((dockSpecs.itemSize * 0.8 - 5) / 2),
															) *
																2 +
															5
														}
													/>
												</AnimatedView>
											</PanGestureHandler>
										</AnimatedView>
										{/* Keep the static list ready so opening does not mount it during the gesture. */}
										<AnimatedView
											pointerEvents={expanded ? 'auto' : 'none'}
											accessibilityElementsHidden={!expanded}
											importantForAccessibility={
												expanded ? 'auto' : 'no-hide-descendants'
											}
											style={[
												styles.expandedFace,
												{ backgroundColor: SURFACE },
												resize.expandedStyle,
											]}
										>
											<View style={{ height: drawerHeight - 16 }}>
												<View style={styles.header}>
													{view === 'servers' && drawerFolder ? (
														<>
															<Icon
																label="Back to all servers"
																onPress={() => changeFolder()}
																name="ArrowSmallLeftIcon"
																color={TEXT_DEFAULT}
																size={30}
															/>
															<FolderTitle
																key={drawerFolder.id}
																folder={drawerFolder}
																style={{ flex: 1, paddingVertical: 8 }}
															/>
														</>
													) : (
														<Tabs
															options={VIEW_OPTIONS}
															value={view}
															onChange={changeView}
														/>
													)}
													<Icon
														label={`Switch to ${grid ? 'list' : 'grid'} view`}
														onPress={() =>
															jsonStorage.set(
																view === 'dms'
																	? { dmLayout: grid ? 'list' : 'grid' }
																	: {
																			layout: grid ? 'list' : 'grid',
																			// Pin the DM layout, which otherwise falls back to this one.
																			dmLayout: data.layouts.dms,
																		},
															)
														}
														name={grid ? 'ListViewIcon' : 'GridSquareIcon'}
														color={TEXT_MUTED}
													/>
													<Icon
														label={
															view === 'servers'
																? 'Create a server'
																: 'Start a direct message'
														}
														onPress={() =>
															open(
																'open creation',
																view === 'servers'
																	? controller.openCreateGuild
																	: controller.openCreateDm,
															)
														}
														name="PlusLargeIcon"
														color={TEXT_MUTED}
													/>
												</View>
												<GestureDetector gesture={pages.gesture}>
													<View
														collapsable={false}
														style={{ flex: 1, overflow: 'hidden' }}
													>
														<AnimatedView
															style={[
																{
																	width: pageWidth * 2,
																	height: '100%',
																	flexDirection: 'row',
																},
																pages.style,
															]}
														>
															{renderPage('servers')}
															{renderPage('dms')}
														</AnimatedView>
													</View>
												</GestureDetector>
											</View>
										</AnimatedView>
									</View>
								</AnimatedView>
							</GestureDetector>
						</View>
					</FocusBackground>
					<FocusLayer store={focusStore} blur={data.focusBlur} onFocusChange={onFocusChange}
						selectedGuildId={data.selectedGuildId} selectedPrivateChannelId={data.selectedPrivateChannelId} />
					{active ? (
						<AnimatedView
							accessibilityLabel={`Dragging ${active.source.name ?? 'Folder'}`}
							accessibilityRole="summary"
							pointerEvents="none"
							style={[
								styles.dragPreview,
								{ left: grid ? 0 : panelLeft + 10, width: previewWidth },
								preview.style,
							]}
						>
							<Item
								item={active.source}
								layout={data.layouts[view]}
								previewWidth={previewWidth}
								animate={false}
							/>
						</AnimatedView>
					) : null}
					{active?.source.kind === 'guild' &&
						active.source.folderId &&
						(drawerFolder || overlayFolder) && (
							<View
								ref={drag.exitTarget}
								collapsable={false}
								onLayout={drag.measureExit}
								pointerEvents="none"
								accessible
								accessibilityRole="image"
								accessibilityLabel="Move server out of folder"
								accessibilityHint="Drag a server onto this arrow and release to make it standalone"
								style={[
									styles.exitTarget,
									{ left: viewportWidth / 2 - 28, bottom: bottomInset + 24 },
								]}
							>
								<View
									style={{
										height: 42,
										justifyContent: 'center',
										transform: [{ scale: active?.outside ? 1.15 : 1 }],
									}}
								>
									<Icon
										name="UndoIcon"
										color={active?.outside ? TEXT_BRAND : TEXT_DEFAULT}
										size={36}
									/>
								</View>
							</View>
						)}
				</AvatarPlayback>
			)
		}
		return memo(function ServerDrawerSurface(props: t.ServerDrawerSurfaceProps) {
			const [ready, setReady] = useState(!!jsonStorage.cache)
			useEffect(() => {
				if (!ready) void jsonStorage.get().then(() => setReady(true))
			}, [ready])
			return ready ? <DrawerSurface {...props} /> : null
		})
	}

	function hitsDropTarget(
		point: t.DragPoint,
		bounds: Native.LayoutRectangle | undefined,
	): boolean {
		if (
			!bounds ||
			![
				point.x,
				point.y,
				bounds.x,
				bounds.y,
				bounds.width,
				bounds.height,
			].every(Number.isFinite) ||
			bounds.width <= 0 ||
			bounds.height <= 0
		)
			return false

		return (
			point.x >= bounds.x - 8 &&
			point.x <= bounds.x + bounds.width + 8 &&
			point.y >= bounds.y - 8 &&
			point.y <= bounds.y + bounds.height + 8
		)
	}

	return createServerDrawerSurface(createController(), signal, jsonStorage)
}
