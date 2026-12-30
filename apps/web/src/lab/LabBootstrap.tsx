/** Purpose: Keep Pumo and the resizable reference reader in one isolated workspace. */
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { PumoApplication } from '../app/shell/PumoRouter';
import { useWorkspace } from '../app/use-workspace';
import { WorkspaceProvider } from '../app/WorkspaceProvider';
import type { Endpoint } from './api-catalog';
import { LabApiView } from './LabApiView';
import { LabDocsView } from './LabDocsView';
import { LabTopbar, type LabView } from './LabTopbar';
import { withActivity } from './activity';
import { clearLabEvents } from './lab-store';
import type { SandboxDrafts } from './sandbox-api';
import { createTracingSandboxGateway } from './tracing-workspace-gateway';
import './lab.css';

const LAB_GATEWAY = withActivity(createTracingSandboxGateway('lab:2026-11:'));
const minApp = 400;
const minReader = 320;
const divider = 12;
const splitKey = 'pumo.lab.splitRatio.v1';

/** Read the last user-selected split before first paint. @returns Valid fraction or the responsive default. */
function readSplit(): number | undefined {
  try {
    const saved = Number(window.localStorage.getItem(splitKey));
    return saved > 0 && saved < 1 ? saved : undefined;
  } catch {
    return undefined;
  }
}

/** Store only explicit changes, independently of sandbox data. @param ratio App fraction, or undefined for the default. @returns Nothing. */
function saveSplit(ratio?: number) {
  try {
    if (ratio === undefined) window.localStorage.removeItem(splitKey);
    else window.localStorage.setItem(splitKey, String(ratio));
  } catch {
    // Keep resizing usable when the browser blocks persistent storage.
  }
}

/** Render the reader and the app without remounting either on resize. @returns Lab layout. */
function LabShell() {
  const { reset } = useWorkspace();
  const [drafts] = useState<SandboxDrafts>(
    /** Keep proposals local to the active session. @returns Empty draft collection. */ () =>
      new Map(),
  );
  const [view, setView] = useState<LabView>(
    new URLSearchParams(window.location.search).get('view') === 'architecture'
      ? 'docs'
      : 'api',
  );
  const [mobileApp, setMobileApp] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [linked, setLinked] = useState<Endpoint>();
  const [generation, setGeneration] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [width, setWidth] = useState(window.innerWidth);
  const [ratio, setRatio] = useState(readSplit);
  const pendingSplit = useRef<number | undefined>(undefined);
  const available = width - divider;
  const maxApp = Math.max(minApp, available - minReader);
  const preferred = Math.max(418, Math.min(available * 0.39, available - 750));
  const appWidth = Math.round(
    Math.max(
      minApp,
      Math.min(maxApp, ratio === undefined ? preferred : ratio * available),
    ),
  );

  useEffect(
    /** Recompute both pane limits on viewport changes. @returns Cleanup. */ () => {
      /** Track the width of the Lab shell. @returns Nothing. */
      function resize() {
        setWidth(window.innerWidth);
      }
      window.addEventListener('resize', resize);
      return /** Stop listening. @returns Nothing. */ () =>
        window.removeEventListener('resize', resize);
    },
    [],
  );

  /** Restore the sandbox and discard drafts and stale responses. @returns Completion. */
  async function handleReset() {
    setResetting(true);
    try {
      await reset('all');
      drafts.clear();
      clearLabEvents();
      setGeneration(generation + 1);
    } finally {
      setResetting(false);
    }
  }

  /** Update the split, deferring storage until a drag ends. @param next App width in pixels. @param dragging Whether the pointer is still moving. @returns Nothing. */
  function resizeTo(next: number, dragging = false) {
    const value = Math.max(minApp, Math.min(maxApp, next)) / available;
    setRatio(value);
    if (dragging) pendingSplit.current = value;
    else saveSplit(value);
  }
  /** Persist the final pointer position once per drag. @returns Nothing. */
  function finishDrag() {
    if (pendingSplit.current === undefined) return;
    saveSplit(pendingSplit.current);
    pendingSplit.current = undefined;
  }
  /** Return to the responsive default across sessions. @returns Nothing. */
  function resetSplit() {
    pendingSplit.current = undefined;
    setRatio(undefined);
    saveSplit();
  }
  /** Capture pointer movement beyond the narrow divider. @param event Pointer press. @returns Nothing. */
  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  /** Follow the pointer across the whole workspace. @param event Pointer motion. @returns Nothing. */
  function drag(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      resizeTo(event.clientX - divider / 2, true);
  }
  /** Allow keyboard resizing and a one-key reset. @param event Key press. @returns Nothing. */
  function move(event: KeyboardEvent) {
    switch (event.key) {
      case 'ArrowLeft':
        resizeTo(appWidth - 24);
        break;
      case 'ArrowRight':
        resizeTo(appWidth + 24);
        break;
      case 'Home':
        resizeTo(minApp);
        break;
      case 'End':
        resizeTo(maxApp);
        break;
      case 'Enter':
        resetSplit();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
  return (
    <div className="pumo-lab-shell" data-mobile-app={mobileApp}>
      <LabTopbar
        view={view}
        mobileApp={mobileApp && width <= 900}
        onView={
          /** Switch the reader or show Pumo on small screens. @param next Requested surface. @returns Nothing. */ (
            next,
          ) => {
            setMobileApp(next === 'app');
            if (next !== 'app') setView(next);
          }
        }
        onReset={handleReset}
        resetting={resetting}
        expanded={expanded}
        onToggleDock={
          /** Keep the current split when returning from full width. @returns Nothing. */ () =>
            setExpanded(!expanded)
        }
      />
      <div
        className="pumo-lab-body"
        data-expanded={expanded}
        style={
          {
            '--lab-app-width': appWidth + 'px',
            '--lab-divider': divider + 'px',
          } as CSSProperties
        }
      >
        <div className="pumo-lab-app-pane" id="lab-application">
          <PumoApplication />
        </div>
        <div
          className="pumo-lab-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-controls="lab-application"
          aria-label="Đổi chiều rộng ứng dụng"
          aria-valuemin={minApp}
          aria-valuemax={maxApp}
          aria-valuenow={appWidth}
          aria-valuetext={appWidth + ' px'}
          tabIndex={0}
          title="Kéo để chia màn hình · Nhấp đúp để về mặc định"
          onPointerDown={start}
          onPointerMove={drag}
          onLostPointerCapture={finishDrag}
          onKeyDown={move}
          onDoubleClick={resetSplit}
        />
        <div className="lab-reader">
          {view === 'docs' && (
            <LabDocsView
              openApi={
                /** Open an operation selected on the map. @param endpoint Linked route. @returns Nothing. */ (
                  endpoint,
                ) => {
                  setLinked(endpoint);
                  setGeneration(generation + 1);
                  setView('api');
                  setMobileApp(false);
                }
              }
            />
          )}
          <LabApiView
            key={generation}
            initial={linked}
            drafts={drafts}
            hidden={view !== 'api'}
          />
        </div>
      </div>
    </div>
  );
}

/** Mount the Lab with its own browser storage. @returns Isolated workspace. */
export default function LabBootstrap() {
  useEffect(
    /** Clear any legacy PWA service worker so Lab always serves fresh API contracts. @returns Nothing. */ () => {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        void navigator.serviceWorker
          .getRegistrations()
          .then(
            /** Unregister stale service workers on this origin. @param regs Active registrations. @returns Nothing. */ (
              regs,
            ) => {
              for (const reg of regs) {
                void reg.unregister();
              }
            },
          )
          .catch(
            /** Ignore service worker inspection failures in restricted contexts. @returns Undefined. */ () =>
              undefined,
          );
      }
    },
    [],
  );
  return (
    <WorkspaceProvider gateway={LAB_GATEWAY}>
      <LabShell />
    </WorkspaceProvider>
  );
}
