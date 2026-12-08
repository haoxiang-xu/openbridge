import { useSurfaceComposite } from "../../BUILTIN_COMPONENTs/material/surface_composite";
import { SURFACE_DITHER_STYLE } from "../../BUILTIN_COMPONENTs/material/surface_dither";
import { SIDEBAR_GLASS_FILTER } from "../../CONTAINERs/config/theme_semantic";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConfigContext } from "../../CONTAINERs/config/context";

import Button from "../../BUILTIN_COMPONENTs/input/button";
import { Input } from "../../BUILTIN_COMPONENTs/input/input";
import Icon from "../../BUILTIN_COMPONENTs/icon/icon";
import { Z } from "../../BUILTIN_COMPONENTs/layer/z_layers";
import {
  ConfirmDeleteModal,
  ContextMenu,
  RenameRow,
} from "./side_menu_components";
import usePresentationPlatform from "../../BUILTIN_COMPONENTs/mini_react/use_presentation_platform";
import useWindowFullscreen from "../../BUILTIN_COMPONENTs/mini_react/use_window_fullscreen";
import { useTranslation } from "../../BUILTIN_COMPONENTs/mini_react/use_translation";
import SuspenseFallback from "../../BUILTIN_COMPONENTs/suspense/suspense_fallback";
import PanelResizeHandle from "../../BUILTIN_COMPONENTs/panel/panel_resize_handle";
import SideMenuBreadcrumb from "./side_menu_breadcrumb";
import SideMenuTeamsPane from "./side_menu_teams_pane";
import useAgentAccounts from "../rooms/use_agent_accounts";
import {
  SIDE_MENU_WIDTH,
  clampSideMenuWidth,
  sideMenuWidthCss,
  writeSideMenuWidthVar,
} from "../../SERVICEs/side_menu_width";
import {
  closeRoom,
  createRoom,
  deleteRoom,
  openRoom,
  refreshRooms,
  renameRoom,
  useRoomsState,
} from "../../SERVICEs/rooms_store";
import {
  buildRoomContextMenuItems,
  buildRoomExplorer,
  roomNodeId,
} from "./side_menu_rooms";

/* eslint-disable import/first -- dynamic import() inside lazy() is not a static import */
const SettingsModal = lazy(() =>
  import("../settings/settings_modal").then((m) => ({ default: m.SettingsModal })),
);
/* eslint-enable import/first */

/* OpenBridge's side menu: the rooms and the agents seated in them, the
   room or agent that is open, and Settings. Everything is Teams, so there
   is no mode to switch: Home is the room list. */
const SideMenu = () => {
  const {
    theme,
    onFragment,
    setOnFragment,
    onThemeMode,
    sideMenuWidth = SIDE_MENU_WIDTH.DEFAULT,
    setSideMenuWidth,
    sideMenuResizing = false,
    setSideMenuResizing,
  } = useContext(ConfigContext);
  const resizeStartWidthRef = useRef(sideMenuWidth);
  const resizeWidthRef = useRef(sideMenuWidth);
  const resizeFrameRef = useRef(0);
  useEffect(() => () => {
    if (resizeFrameRef.current) cancelAnimationFrame(resizeFrameRef.current);
  }, []);
  const isFullScreen = useWindowFullscreen();
  const { t } = useTranslation();
  const isDark = onThemeMode === "dark_mode";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const lazyMountedRef = useRef({});
  if (settingsOpen) lazyMountedRef.current.settings = true;

  const [relativeNow, setRelativeNow] = useState(() => Date.now());
  const [contextMenu, setContextMenu] = useState({ visible: false, x: 0, y: 0, node: null });
  const [confirmDelete, setConfirmDelete] = useState({ open: false, node: null });
  const [teamsQuery, setTeamsQuery] = useState("");
  const activeQuery = teamsQuery;
  const setActiveQuery = setTeamsQuery;

  const roomsState = useRoomsState();
  const activeRoomId = roomsState.activeRoomId;
  const activeRoom = activeRoomId
    ? roomsState.rooms.find((room) => room.room_id === activeRoomId) || null
    : null;
  const teamsAccounts = useAgentAccounts(roomsState.available);
  const teamsAgent = roomsState.activeAgentId
    ? teamsAccounts.agents.find((agent) => agent.agent_id === roomsState.activeAgentId) || null
    : null;
  const [roomRenaming, setRoomRenaming] = useState({ nodeId: null, value: "" });
  useEffect(() => {
    refreshRooms();
    /* Agents post while the app is open; the list's order and ages follow
       without a push channel. */
    const timer = window.setInterval(() => refreshRooms(), 10 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const platform = usePresentationPlatform();
  const isDarwin = platform === "darwin";
  const reserveDarwinTrafficLights = isDarwin && !isFullScreen;
  const sidebarFallback = isDark ? "#151515" : "rgb(245, 245, 245)";
  const sideMenuBackgroundColor = `var(--ob-sidebar-glass, ${sidebarFallback})`;
  const sidebarFilter = SIDEBAR_GLASS_FILTER;
  const surface = useSurfaceComposite({
    backgroundColor: sideMenuBackgroundColor,
    backdropFilter: sidebarFilter,
    enabled: true,
  });

  useEffect(() => {
    const timer = window.setInterval(() => setRelativeNow(Date.now()), 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const closeContextMenu = useCallback(
    () => setContextMenu((c) => ({ ...c, visible: false })),
    [],
  );

  const handleContextMenu = useCallback((storeNode, event) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ visible: true, x: event.clientX, y: event.clientY, node: storeNode });
  }, []);

  const handleNewRoom = useCallback(async () => {
    closeContextMenu();
    try {
      const created = await createRoom({ name: t("rooms.default_name") });
      const roomId = created?.room?.room_id;
      if (roomId) {
        setRoomRenaming({ nodeId: roomNodeId(roomId), value: created.room.name });
      }
    } catch (error) {
      console.error("[side-menu] could not create a chat room:", error);
    }
  }, [closeContextMenu, t]);

  const handleStartRoomRename = useCallback(
    (node) => {
      closeContextMenu();
      if (node?.id) setRoomRenaming({ nodeId: node.id, value: node.label || "" });
    },
    [closeContextMenu],
  );

  const roomExplorer = useMemo(
    () =>
      buildRoomExplorer({
        rooms: roomsState.rooms,
        memberPreviews: roomsState.memberPreviews,
        query: teamsQuery,
        relativeNow,
        handlers: {
          onSelect: openRoom,
          onContextMenu: handleContextMenu,
          onStartRename: handleStartRoomRename,
        },
      }),
    [
      roomsState.rooms,
      roomsState.memberPreviews,
      teamsQuery,
      relativeNow,
      handleContextMenu,
      handleStartRoomRename,
    ],
  );

  const roomExplorerData = useMemo(() => {
    if (!roomRenaming.nodeId || !roomExplorer.data[roomRenaming.nodeId]) {
      return roomExplorer.data;
    }
    const target = roomExplorer.data[roomRenaming.nodeId];
    const finish = async (value) => {
      setRoomRenaming({ nodeId: null, value: "" });
      const name = String(value ?? "").trim();
      if (name && name !== target.label) {
        try {
          await renameRoom(target.roomId, name);
        } catch (error) {
          console.error("[side-menu] could not rename the chat room:", error);
        }
      }
    };
    return {
      ...roomExplorer.data,
      [roomRenaming.nodeId]: {
        ...target,
        component: ({ node }) => (
          <RenameRow
            node={node}
            initialValue={roomRenaming.value}
            onConfirm={finish}
            onCancel={() => setRoomRenaming({ nodeId: null, value: "" })}
            isDark={isDark}
          />
        ),
      },
    };
  }, [roomExplorer.data, roomRenaming, isDark]);

  const contextMenuItems = useMemo(
    () =>
      contextMenu.node?.entity === "room"
        ? buildRoomContextMenuItems({
            node: contextMenu.node,
            onOpen: (node) => {
              closeContextMenu();
              openRoom(node.roomId);
            },
            onRename: handleStartRoomRename,
            onDelete: (node) => {
              closeContextMenu();
              setConfirmDelete({ open: true, node });
            },
            t,
          })
        : [],
    [contextMenu.node, closeContextMenu, handleStartRoomRename, t],
  );

  return (
    <div
      style={{
        transition: sideMenuResizing ? "none" : "width 0.3s ease",
        position: "absolute",
        top: 0,
        left: 0,
        bottom: 0,
        width: onFragment === "side_menu" ? sideMenuWidthCss(sideMenuWidth) : 0,
        backgroundColor: sideMenuBackgroundColor,
        backdropFilter: sidebarFilter,
        WebkitBackdropFilter: sidebarFilter,
        ...SURFACE_DITHER_STYLE,
        ...surface.style,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        zIndex: Z.APP_CHROME_TOP,
      }}
    >
      {surface.definition}
      <Button
        prefix_icon={
          onFragment === "main" ? "side_menu_left" : "side_menu_close"
        }
        ariaLabel={
          onFragment === "main" ? "Open sidebar" : "Close sidebar"
        }
        style={{
          position: "absolute",
          top: 25,
          transform: "translate(-50%, -50%)",
          left: reserveDarwinTrafficLights ? 90 : 14,
          fontSize: 14,
          marginLeft: 12,
          WebkitAppRegion: "no-drag",
        }}
        onClick={() => {
          if (onFragment === "main") {
            setOnFragment("side_menu");
          } else {
            setOnFragment("main");
          }
        }}
      />


      {/* Where the side menu is, and the way home: Teams, then the open
          room or agent by name. */}
      <div style={{ position: "absolute", top: 47, left: 12, right: 12 }}>
        <SideMenuBreadcrumb
          isDark={isDark}
          crumbs={[
            {
              key: "teams",
              icon: "home_door",
              label: t("side_menu.teams"),
              onClick: activeRoom || teamsAgent ? closeRoom : undefined,
            },
            ...(activeRoom
              ? [{ key: "room", icon: "chat_room", label: activeRoom.name || t("rooms.default_name"), showLabel: true }]
              : teamsAgent
                ? [{ key: "agent", icon: "user", label: teamsAgent.display_name || "", showLabel: true }]
                : []),
          ]}
        />
      </div>

      {/* The search field stays put like the breadcrumb above it; only what
          is under it slides. It searches whichever pane is showing, and
          each pane keeps its own query. */}
      <label
        data-testid="side-menu-search"
        style={{ position: "absolute", top: 88, left: 12, right: 12, display: "block" }}
      >
        <Input
          prefix_icon="search"
          no_separator
          value={activeQuery}
          set_value={setActiveQuery}
          placeholder={t("side_menu.search")}
          postfix_component={
            activeQuery ? (
              <div
                style={{
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveQuery("");
                }}
              >
                <Icon
                  src="delete_input"
                  style={{ width: 18, height: 18 }}
                  color={theme?.color || (isDark ? "#CCC" : "#444")}
                />
              </div>
            ) : undefined
          }
          style={{
            fontSize: 12,
            height: 32,
            width: "100%",
            boxSizing: "border-box",
            borderRadius: 6,
            WebkitAppRegion: "no-drag",
            color: theme?.color || (isDark ? "#CCC" : "#222"),
            outline: {
              onFocus: isDark
                ? "1px solid rgba(255,255,255,0.18)"
                : "1px solid rgba(0,0,0,0.18)",
              onBlur: isDark
                ? "1px solid rgba(255,255,255,0.06)"
                : "1px solid rgba(0,0,0,0.08)",
            },
            boxShadow: "none",
          }}
        />
      </label>

      <div
        data-testid="side-menu-panes"
        style={{
          position: "absolute",
          top: 124,
          left: 0,
          right: 0,
          bottom: 58,
          overflow: "hidden",
          boxSizing: "border-box",
          padding: "0 12px",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <SideMenuTeamsPane
          theme={theme}
          isDark={isDark}
          t={t}
          query={teamsQuery}
          roomsAvailable={roomsState.available}
          roomData={roomExplorerData}
          roomRoot={roomExplorer.root}
          activeRoomNodeId={activeRoomId ? roomNodeId(activeRoomId) : null}
          activeAgentId={roomsState.activeAgentId}
          agents={teamsAccounts.agents}
          contextMenuNodeId={contextMenu.visible ? contextMenu.node?.id : undefined}
          onNewRoom={handleNewRoom}
        />
      </div>

      {typeof setSideMenuWidth === "function" && (
        <PanelResizeHandle
          testId="side-menu-resize-handle"
          pillTestId="side-menu-resize-pill"
          isDark={isDark}
          visible={onFragment === "side_menu"}
          style={{ top: 0, bottom: 0, right: 0 }}
          onDragStart={() => {
            resizeStartWidthRef.current = sideMenuWidth;
            resizeWidthRef.current = sideMenuWidth;
            if (typeof setSideMenuResizing === "function") {
              setSideMenuResizing(true);
            }
          }}
          onDrag={(dx) => {
            /* No render per move: the CSS variable carries the width, at
               most once a frame. */
            resizeWidthRef.current = clampSideMenuWidth(
              resizeStartWidthRef.current + dx,
            );
            if (resizeFrameRef.current) return;
            resizeFrameRef.current = requestAnimationFrame(() => {
              resizeFrameRef.current = 0;
              writeSideMenuWidthVar(resizeWidthRef.current);
            });
          }}
          onDragEnd={() => {
            if (resizeFrameRef.current) {
              cancelAnimationFrame(resizeFrameRef.current);
              resizeFrameRef.current = 0;
            }
            writeSideMenuWidthVar(resizeWidthRef.current);
            if (typeof setSideMenuWidth === "function") {
              setSideMenuWidth(resizeWidthRef.current);
            }
            if (typeof setSideMenuResizing === "function") {
              setSideMenuResizing(false);
            }
          }}
        />
      )}

      <Button
        prefix_icon="settings"
        label={t("side_menu.settings")}
        style={{
          position: "absolute",
          bottom: 12,
          left: 12,
          fontSize: 14,
          WebkitAppRegion: "no-drag",
        }}
        onClick={() => setSettingsOpen(true)}
      />

      <Suspense fallback={<SuspenseFallback fullscreen />}>
        {lazyMountedRef.current.settings && (
          <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        )}
      </Suspense>

      <ContextMenu
        visible={contextMenu.visible}
        x={contextMenu.x}
        y={contextMenu.y}
        items={contextMenuItems}
        onClose={closeContextMenu}
        isDark={isDark}
      />

      <ConfirmDeleteModal
        open={confirmDelete.open}
        onClose={() => setConfirmDelete({ open: false, node: null })}
        onConfirm={() => {
          const node = confirmDelete.node;
          setConfirmDelete({ open: false, node: null });
          if (node?.entity !== "room") return;
          deleteRoom(node.roomId).catch((error) =>
            console.error("[side-menu] could not delete the chat room:", error),
          );
        }}
        label={confirmDelete.node?.label || ""}
        isDark={isDark}
      />
    </div>
  );
};

export default SideMenu;
