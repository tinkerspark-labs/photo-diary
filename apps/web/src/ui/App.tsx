import { Fragment, useEffect } from 'react';
import { checkSession } from '../api/session.js';
import { session } from '../api/sessionStore.js';
import { docs } from '../api/docs.js';
import { panels } from '../api/panelsInstance.js';
import { diaryIdOf, type Route } from '../api/router.js';
import { checkNow, startMonitor } from '../api/reachability.js';
import { BackEditor } from './BackEditor.js';
import { BackupScreen } from './BackupScreen.js';
import { HelpScreen } from './HelpScreen.js';
import { ChecklistScreen } from './ChecklistScreen.js';
import { CoverEditor } from './CoverEditor.js';
import { ExportScreen } from './ExportScreen.js';
import { FrontMatterEditor } from './FrontMatterEditor.js';
import { DatesScreen } from './DatesScreen.js';
import { DebugScreen } from './DebugScreen.js';
import { DiaryHome } from './DiaryHome.js';
import { LoginForm, LoginHero } from './Login.js';
import { MyDiaries } from './MyDiaries.js';
import { DeviceNamePrompt, Notices, SaveState } from './Notices.js';
import { AccountMenu } from './AccountMenu.js';
import { AccountScreen, MustChangePassword } from './AccountScreen.js';
import { MustSetUpMfa } from './MfaPanel.js';
import { ListsScreen } from './ListsScreen.js';
import { GalleryScreen } from './GalleryScreen.js';
import { AdminScreen } from './AdminScreen.js';
import { ServerBanner } from './ServerBanner.js';
import { SchoolsScreen } from './SchoolsScreen.js';
import { SettingsScreen } from './SettingsScreen.js';
import { WeekEditor } from './WeekEditor.js';
import { MonthEditor } from './MonthEditor.js';
import { hrefOf, useRoute } from './useRoute.js';
import { useEditable } from './useEditable.js';
import { useVanilla } from './useStore.js';
import { Library, LIBRARY_SHEET } from './Library.js';

/** Lifts panels above the phone keyboard: the visual viewport shrinks when it opens (--kb is how much it covers). */
function useKeyboardLift() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const set = () => {
      const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty('--kb', `${Math.round(covered)}px`);
      document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    };
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
    };
  }, []);
}

export function App() {
  const phase = useVanilla(session, (s) => s.phase);
  const mustChange = useVanilla(session, (s) => s.account?.mustChangePassword);
  // Away from home with no authenticator app yet: nothing else works until it is set up (G-30).
  const mustSetUpMfa = useVanilla(session, (s) => s.account?.mfaSetupRequired);
  const serverUp = useEditable();
  const route = useRoute();
  // "Can look": the diary's screens switch editing off, except the ones that only read or make a PDF.
  const diaryRow = useVanilla(docs.store, (s) => {
    const id = diaryIdOf(route);
    return id ? s.diaries[id] : undefined;
  });
  const lookOnly =
    diaryRow?.role === 'view' && route.name !== 'export' && route.name !== 'checklist';
  const editable = serverUp && !lookOnly;
  useKeyboardLift();

  useEffect(() => {
    void checkNow();
    void checkSession();
    const stopMonitor = startMonitor();
    const detach = docs.attach();
    return () => {
      stopMonitor();
      detach();
      panels.destroy();
    };
  }, []);

  return (
    <>
      <ServerBanner />
      {phase === 'unknown' && <p style={{ padding: '1rem' }}>Opening your diary…</p>}
      {phase === 'out' && (
        <div className="login">
          <div className="login__stage">
            <LoginHero />
            <LoginForm />
          </div>
        </div>
      )}
      {phase === 'in' && mustChange && <MustChangePassword />}
      {phase === 'in' && !mustChange && mustSetUpMfa && <MustSetUpMfa />}
      {(phase === 'expired' || (phase === 'in' && !mustChange && !mustSetUpMfa)) && (
        <>
          <header className="app-bar">
            {route.name !== 'diaries' && (
              <a
                className="btn btn--quiet"
                href={hrefOf(
                  diaryIdOf(route) && route.name !== 'diary'
                    ? { name: 'diary', id: diaryIdOf(route)! }
                    : { name: 'diaries' },
                )}
              >
                {diaryIdOf(route) && route.name !== 'diary'
                  ? diaryRow?.kind === 'calendar'
                    ? 'All months'
                    : 'All weeks'
                  : 'My diaries'}
              </a>
            )}
            <p className="app-bar__title">
              {diaryIdOf(route) && route.name !== 'diary' && diaryRow?.title
                ? diaryRow.title
                : 'Photo Diary'}
            </p>
            <SaveState />
            <AccountMenu />
          </header>
          {/* data-editable is what the screens follow: false means read-only while the server is away (DD-05). */}
          <main
            data-editable={editable}
            className={
              ['week', 'month', 'cover', 'back', 'front', 'dates'].includes(route.name)
                ? 'wide'
                : undefined
            }
          >
            <DeviceNamePrompt />
            <Notices />
            {diaryRow?.role === 'view' && (
              <p className="notice notice--info" role="status">
                {diaryRow.ownerName
                  ? `${diaryRow.ownerName} shared this diary with you`
                  : 'This diary is shared with you'}
                . You can look at it and make a PDF, but not change it.
              </p>
            )}
            <fieldset className="bare-fieldset" disabled={lookOnly}>
              <Screen />
            </fieldset>
          </main>
          {diaryIdOf(route) && (
            <nav className="tabs" aria-label="Diary">
              <a
                href={hrefOf({ name: 'diary', id: diaryIdOf(route)! })}
                aria-current={
                  route.name === 'diary' || route.name === 'week' || route.name === 'month'
                    ? 'page'
                    : undefined
                }
              >
                {diaryRow?.kind === 'calendar' ? 'Months' : 'Weeks'}
              </a>
              {/* On every diary screen: the screens that carry the library panel themselves, and LibraryForRoute for the rest. */}
              <a
                href="#photos"
                onClick={(e) => {
                  e.preventDefault();
                  panels.open(LIBRARY_SHEET);
                }}
              >
                Photos
              </a>
            </nav>
          )}
          <LibraryForRoute />
        </>
      )}
      {phase === 'expired' && (
        <div className="login-overlay" role="dialog" aria-modal="true" aria-label="Log in again">
          <LoginForm expired />
        </div>
      )}
    </>
  );
}

/** The library sheet on screens that don't carry their own (the page list, the week screen, and the cover and back editors do). */
const OWN_LIBRARY = ['diary', 'week', 'month', 'cover', 'back'];
function LibraryForRoute() {
  const route = useRoute();
  return OWN_LIBRARY.includes(route.name) ? null : <Library />;
}

function Screen() {
  const route = useRoute();
  // Each diary's screen starts fresh: nothing from the diary she was just on stays on it.
  return <Fragment key={`${route.name}:${diaryIdOf(route) ?? ''}`}>{screenFor(route)}</Fragment>;
}

function screenFor(route: Route) {
  switch (route.name) {
    case 'diaries':
      return <MyDiaries />;
    case 'diary':
      return <DiaryHome id={route.id} />;
    case 'week':
      return <WeekEditor id={route.id} week={route.week} />;
    case 'month':
      return <MonthEditor id={route.id} month={route.month} />;
    case 'cover':
      return <CoverEditor id={route.id} />;
    case 'back':
      return <BackEditor id={route.id} />;
    case 'dates':
      return <DatesScreen id={route.id} />;
    case 'checklist':
      return <ChecklistScreen id={route.id} />;
    case 'schools':
      return <SchoolsScreen id={route.id} />;
    case 'export':
      return <ExportScreen id={route.id} />;
    case 'front':
      return <FrontMatterEditor id={route.id} />;
    case 'settings':
      return <SettingsScreen id={route.id} />;
    case 'backup':
      return <BackupScreen />;
    case 'account':
      return <AccountScreen />;
    case 'admin':
      return <AdminScreen />;
    case 'lists':
      return <ListsScreen />;
    case 'gallery':
      return <GalleryScreen album={route.album} />;
    case 'help':
      return <HelpScreen topic={route.topic} />;
    case 'debug':
      return <DebugScreen />;
    default:
      return <p>This screen is coming soon.</p>;
  }
}
