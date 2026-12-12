import {
  StrictMode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import { lazyView } from './app/lazy-view.js';
import { ConfirmProvider, StatusMessage, ToastHost, applySeedTheme } from '@hentai-park/design-system';
import { workIdentityKey } from '@hentai-park/domain-model';
import './tokens.css';
import './styles.css';
import './controls.css';
import './desktop.css';
import './discovery.css';
import './refactor-ux.css';
import './session.css';
import appIcon from './app-icon.png';
import { allPages, api, request, subscribeEvents, type Session } from './api.js';
import {
  CategoryCatalog,
  type LibraryCategory,
  KeepAliveView,
  SourceCatalog,
  SourceNames,
  currentRoute,
  navigateClick,
  routes,
  type Route,
} from './app/app-context.js';
import { AppLockGate } from './app-lock.js';
import { clearBrowseSessions, handleBrowseSessionEvent } from './browse-session-cache.js';
import { NavigationIcon, categoryLabels, domainHref, domainOrder } from './browse-ui.js';
import { DesktopBack, DesktopScrollTop } from './desktop-navigation.js';
import { languageNames, pluginText, setLanguage, t, useLanguage } from './i18n.js';
import {
  recordInternalPush,
  resolveThemePreference,
  setThemeMode,
  sharedStateStore,
  usePageLifecycle,
  useScrollRestoration,
  useSharedState,
  useThemeMode,
} from './native.js';
import { PageHeader, errorMessage, useAsync, useServerVersion } from './page-ui.js';
import { DiscoverPage } from './pages/discover-page.js';
import { PreferenceSettingsContext as PreferenceContext, PreferencesProvider, usePreferences } from './preferences.js';
import { settingsSectionTitles } from './app/settings-navigation.js';

/* Load heavy views on first visit. Mounted root views keep their state. */
const OfflinePage = lazyView(() => import('./data-controls.js').then(m => m.OfflinePage));
const DownloadsPage = lazyView(() => import('./pages/downloads-page.js').then(m => m.DownloadsPage));
const LibraryPage = lazyView(() => import('./pages/library-page.js').then(m => m.LibraryPage));
const CommentLinkDestination = lazyView(() => import('./content-controls.js').then(m => m.CommentLinkDestination));
const SettingsPage = lazyView(() => import('./settings-page.js').then(m => m.SettingsPage));
const SearchPage = lazyView(() => import('./pages/search-page.js').then(m => m.SearchPage));
const ReverseSearch = lazyView(() => import('./pages/search-page.js').then(m => m.ReverseSearch));
const SourcePage = lazyView(() => import('./pages/source-page.js').then(m => m.SourcePage));
const SourcesPage = lazyView(() => import('./pages/source-page.js').then(m => m.SourcesPage));
const WorkPage = lazyView(() => import('./pages/work-page.js').then(m => m.WorkPage));
const ReaderPage = lazyView(() => import('./pages/reader-page.js').then(m => m.ReaderPage));
const AlbumPage = lazyView(() => import('./pages/album-page.js').then(m => m.AlbumPage));
const RankingsPage = lazyView(() => import('./rankings.js').then(m => m.RankingsPage));
const SubscriptionsPage = lazyView(() => import('./subscriptions-page.js').then(m => m.SubscriptionsPage));
const ChannelPage = lazyView(() => import('./extended-pages.js').then(m => m.ChannelPage));
const GameDownloadRecovery = lazyView(() => import('./extended-pages.js').then(m => m.GameDownloadRecovery));
const PostPage = lazyView(() => import('./extended-pages.js').then(m => m.PostPage));
const TavernLibraryPage = lazyView(() => import('./extended-pages.js').then(m => m.TavernLibraryPage));
const LogsPage = lazyView(() => import('./pages/logs-and-licenses.js').then(m => m.LogsPage));
const LicensesPage = lazyView(() => import('./pages/logs-and-licenses.js').then(m => m.LicensesPage));

function SessionFrame({ children, age }: { children: ReactNode; age?: boolean }) {
  return (
    <main className="session-gate">
      <div className="session-frame">
        <section className="session-panel">
          <div className="session-brand">
            <img src={appIcon} alt="" />
            <strong>HentaiPark</strong>
            {age && <span dir="ltr">18+</span>}
          </div>
          {children}
        </section>
      </div>
    </main>
  );
}

function SessionGate() {
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof api.settings>>>();
  const initialSettings = snapshot?.settings;
  const ageConfirmed = initialSettings ? initialSettings.ageConfirmed === true : undefined;
  const [check, setCheck] = useState(0);
  const failedSettingsRead = useRef(false);

  useEffect(() => {
    const recheck = () => {
      setSnapshot(undefined);
      setCheck(value => value + 1);
    };
    window.addEventListener('hp:recheck-session', recheck);
    return () => window.removeEventListener('hp:recheck-session', recheck);
  }, []);

  useEffect(() => {
    if (!session?.authenticated || session.locked) {
      setSnapshot(undefined);
      return;
    }
    let live = true;
    failedSettingsRead.current = false;
    void api
      .settings()
      .then(async (value) => {
        await setLanguage(String(value.settings.language ?? ''));
        if (live) {
          setSnapshot(value);
          const theme = resolveThemePreference(value.settings.theme);
          setThemeMode(theme);
          document.documentElement.dataset.theme = theme;
          applySeedTheme(value.settings.seedColor as number | undefined, theme);
        }
      })
      .catch((reason) => {
        if (live && session.locked !== true) {
          failedSettingsRead.current = true;
          setError(errorMessage(reason));
        }
      });
    return () => {
      live = false;
    };
  }, [session?.authenticated, session?.locked, session?.sessionId, check]);

  useEffect(() => {
    clearBrowseSessions();
    sharedStateStore.reset();
  }, [session?.sessionId, session?.authenticated]);

  const revision = useRef(0);
  const refresh = useCallback(() => {
    const id = ++revision.current;
    setError(undefined);
    void api.session.get()
      .then(value => {
        if (id !== revision.current) return;
        setSession(value);
        // Reconnecting can return the same session ID. Retry a failed bootstrap read
        // in that case too, without ever replaying a consent or credential submission.
        if (failedSettingsRead.current && value.authenticated && !value.locked) {
          failedSettingsRead.current = false;
          setCheck(attempt => attempt + 1);
        }
      })
      .catch(reason => { if (id === revision.current) setError(errorMessage(reason)); });
  }, []);

  useEffect(() => {
    refresh();
    const expire = () => {
      revision.current++;
      setSnapshot(undefined);
      setSession(value => value ? { ...value, authenticated: false } : { sessionId: '', mode: 'server', authenticated: false });
    };
    const rotated = () => {
      setSession(undefined);
      setSnapshot(undefined);
      refresh();
    };
    window.addEventListener('hp:unauthorized', expire);
    window.addEventListener('hp:session-rotated', rotated);
    window.addEventListener('hp:retry-read', refresh);
    return () => {
      revision.current++;
      window.removeEventListener('hp:unauthorized', expire);
      window.removeEventListener('hp:session-rotated', rotated);
      window.removeEventListener('hp:retry-read', refresh);
    };
  }, [refresh]);

  const login = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const value = await api.session.login(token);
      setToken('');
      setSession(value);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  if (!error && (!session || (session.authenticated && !session.locked && ageConfirmed === undefined))) {
    return <main className="session-gate" role="status">{session ? t('正在读取实例设置') : t('正在连接实例')}</main>;
  }
  if (session?.authenticated && session.locked === true) {
    return (
      <AppLockGate initialLocked onUnlock={refresh}>
        <div style={{ minHeight: '100dvh' }} />
      </AppLockGate>
    );
  }
  if (session?.authenticated && ageConfirmed === true && initialSettings &&
      initialSettings.onboardingCompleted !== true && initialSettings.onboarded !== true) {
    return (
      <WebOnboarding
        initial={initialSettings}
        session={session}
        onComplete={setSnapshot}
      />
    );
  }
  if (session?.authenticated && ageConfirmed === true && snapshot) {
    return (
      <PreferencesProvider key={session.sessionId} initial={snapshot}>
        <SessionContents eventSequence={snapshot.eventSequence} />
      </PreferencesProvider>
    );
  }
  if (session?.authenticated) {
    return (
      <SessionFrame age>
        <h1>{ageConfirmed === false ? t('年龄与隐私确认') : t('读取或确认失败')}</h1>
        <p>{t('本实例包含仅供成年人浏览的内容。收藏、进度与后台任务由整个单用户实例共享；图片反搜上传仅用于本次查询。')}</p>
        {ageConfirmed === false ? (
          <button
            className="primary-link"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void api
                .updateSettings({ ageConfirmed: true })
                .then(setSnapshot)
                .catch((reason) => setError(errorMessage(reason)))
                .finally(() => setBusy(false));
            }}
          >
            {t('我已满18岁并继续')}
          </button>
        ) : null}
        {error ? (
          <StatusMessage tone="danger" title={t('读取或确认失败')}>
            {error}
            <button className="chip" onClick={() => { setError(undefined); setCheck(value => value + 1); }}>
              {t('重试')}
            </button>
          </StatusMessage>
        ) : null}
      </SessionFrame>
    );
  }
  return (
    <SessionFrame>
      <h1>{session ? t('登录实例') : t('连接或认证失败')}</h1>
      <p>{t('当前页面地址会保留，认证后继续。')}</p>
      {session ? (
        <form onSubmit={(e) => void login(e)}>
          <label>
            {t('实例访问凭据')}
            <input
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              autoComplete="current-password"
              required={session.mode === 'server'}
            />
          </label>
          <button className="primary-link" disabled={busy} type="submit">
            {busy ? t('正在登录') : t('登录')}
          </button>
        </form>
      ) : null}
      {error ? (
        <StatusMessage tone="danger" title={session ? t('连接或认证失败') : t('请确认实例已启动且当前地址可访问。')}>
          {error}
          {!session && <button className="chip" onClick={refresh}>{t('重试')}</button>}
        </StatusMessage>
      ) : null}
    </SessionFrame>
  );
}

function WebOnboarding({ initial, session, onComplete }: { initial: Record<string, unknown>; session: Session; onComplete: (next: Awaited<ReturnType<typeof api.settings>>) => void }) {
  const [step, setStep] = useState<'privacy' | 'interests'>('privacy');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ message: string; categories: string[] } | null>(null);
  const [blur, setBlur] = useState(initial.coverBlur === true);
  const [lock, setLock] = useState(initial.appLockEnabled === true);
  const [hasPin, setHasPin] = useState(Boolean(session.hasPin));
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const showPin = lock && !hasPin;
  const needsPin = showPin && (!session.hasInstanceCredential || pin.length > 0);
  const [categories, setCategories] = useState<string[]>(() => {
    const saved = initial.homeCategories;
    const selected = Array.isArray(saved) ? domainOrder.filter((key) => saved.includes(key)) : [];
    return selected.length ? selected : [...domainOrder];
  });

  const continuePrivacy = async () => {
    if (needsPin) {
      setBusy(true);
      try {
        await api.session.setAppLockPin(pin.trim());
        setHasPin(true);
        setPin('');
      } catch (reason) {
        setPinError(errorMessage(reason));
        return;
      } finally {
        setBusy(false);
      }
    }
    setPinError('');
    setStep('interests');
  };

  const finish = async (nextCategories: string[]) => {
    setBusy(true);
    setFailure(null);
    try {
      const next = await api.updateSettings({
        coverBlur: blur,
        appLockEnabled: lock,
        homeCategories: nextCategories,
        onboardingCompleted: true,
      });
      onComplete(next);
    } catch (reason) {
      setFailure({ message: errorMessage(reason), categories: nextCategories });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SessionFrame>
      <nav className="onboarding-steps" aria-label={t('设置分组')}>
        <span aria-current={step === 'privacy' ? 'step' : undefined}>{t('隐私与安全')}</span>
        <span aria-current={step === 'interests' ? 'step' : undefined}>{t('首页内容')}</span>
      </nav>
      {step === 'privacy' ? (
        <>
          <h1>{t('隐私与安全')}</h1>
          <p>{t('先确认封面和应用锁偏好，之后可在“我的”中随时修改。')}</p>
          <label className="settings-toggle">
            <span>{t('模糊封面')}</span>
            <input type="checkbox" role="switch" checked={blur} onChange={(event) => setBlur(event.target.checked)} />
          </label>
          <label className="settings-toggle">
            <span>{t('启用应用锁')}</span>
            <input type="checkbox" role="switch" checked={lock} disabled={busy} onChange={(event) => {
              setLock(event.target.checked);
              setPinError('');
              setPin('');
            }} />
          </label>
          {showPin && (
            <label>
              {t('设置应用锁 PIN（推荐）')}
              <input type="password" autoComplete="new-password" minLength={4} maxLength={64}
                placeholder={t('至少 4 位字符')} value={pin} disabled={busy}
                onChange={(event) => setPin(event.target.value)} />
            </label>
          )}
          {pinError && <StatusMessage tone="danger" title={t('操作未完成，请重试。')}>{pinError}</StatusMessage>}
          <button className="primary-link" disabled={busy || (needsPin && pin.trim().length < 4)} onClick={() => void continuePrivacy()}>
            {t('继续')}
          </button>
        </>
      ) : (
        <>
          <h1>{t('首页内容')}</h1>
          <p>{t('选择后会用于发现页的默认内容分类；也可以跳过。')}</p>
          <div className="multi-pill-group" style={{ marginBottom: 20 }}>
            {domainOrder.map((category) => {
              const checked = categories.includes(category);
              return (
                <button
                  key={category}
                  type="button"
                  className={`chip ${checked ? 'active' : ''}`}
                  aria-pressed={checked}
                  disabled={busy}
                  onClick={() => {
                    setFailure(null);
                    setCategories((current) =>
                      current.includes(category) ? current.filter((item) => item !== category) : [...current, category]
                    );
                  }}
                >
                  {t(categoryLabels[category] ?? category)}
                </button>
              );
            })}
          </div>
          <div className="action-row">
            <button className="chip" disabled={busy} onClick={() => { setFailure(null); setStep('privacy'); }}>
              {t('上一步')}
            </button>
            <button className="chip" disabled={busy} onClick={() => void finish([])}>
              {t('跳过')}
            </button>
            <button className="primary-link" disabled={busy || categories.length === 0}
              onClick={() => void finish(categories.length === domainOrder.length ? [] : categories)}>
              {busy ? t('正在保存') : t('完成')}
            </button>
          </div>
        </>
      )}
      {failure ? (
        <StatusMessage tone="danger" title={t('操作未完成，请重试。')}>
          {failure.message}
          <button className="chip" disabled={busy} onClick={() => void finish(failure.categories)}>
            {t('重试')}
          </button>
        </StatusMessage>
      ) : null}
    </SessionFrame>
  );
}

function SessionContents({ eventSequence }: { eventSequence?: number }) {
  const { recheckAfterUnlock } = usePreferences();
  return (
    <AppLockGate onUnlock={recheckAfterUnlock}>
      <App eventSequence={eventSequence} />
    </AppLockGate>
  );
}

function App({ eventSequence }: { eventSequence?: number }) {
  const initialSequence = useRef(eventSequence);
  const language = useLanguage();
  const preferences = usePreferences();
  const confirmed = preferences.confirmed.settings;
  const sourceNameVersion = useServerVersion(['plugin.installed']);
  const sourceNameState = useAsync(() => allPages(api.sources), [], undefined, { refreshKey: sourceNameVersion });
  const sourceNames = Object.fromEntries(
    (sourceNameState.data ?? []).map((item) => [
      item.source,
      pluginText(item.manifest ?? {}, String(item.manifest?.name ?? item.source)),
    ]),
  );
  const [categoryAttempt, setCategoryAttempt] = useState(0);
  const categoryVersion = useServerVersion(['collection.changed', 'backup.restored', 'sync.required']);
  const categories = useAsync(
    (signal) => request<{ items: LibraryCategory[] }>('/api/v1/categories', { signal }),
    [], undefined, { refreshKey: categoryVersion + categoryAttempt },
  );
  const items = categories.data?.items ?? [];
  const categoryCatalog = {
    items, names: Object.fromEntries(items.map(({ id, name }) => [id, name])),
    loading: categories.loading, error: categories.error, retry: () => setCategoryAttempt(value => value + 1),
  };

  const [location, setLocation] = useState(currentRoute());
  const shared = useSharedState();
  const theme = useThemeMode();
  const themePreference = useRef<unknown>(preferences.settings.theme);
  themePreference.current = preferences.settings.theme;
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navigationCollapsed, setNavigationCollapsed] = useState(() => {
    try {
      return localStorage.getItem('hp:desktop-navigation-collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const setTheme = (next: 'light' | 'dark') => {
    if (preferences.settings.theme !== next) void preferences.save({ theme: next });
  };

  const toggleNavigation = () =>
    setNavigationCollapsed((previous) => {
      const next = !previous;
      try {
        localStorage.setItem('hp:desktop-navigation-collapsed', String(next));
      } catch {
        /* ignore */
      }
      return next;
    });

  const [syncError, setSyncError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const handler = (event: Event) => setSyncError(String((event as CustomEvent).detail ?? t('同步失败')));
    window.addEventListener('hp:sync-error', handler);
    return () => window.removeEventListener('hp:sync-error', handler);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && mobileOpen) {
        setMobileOpen(false);
        document.getElementById('navigation-toggle')?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  useEffect(() => {
    if (mobileOpen) document.querySelector<HTMLAnchorElement>('#mobile-navigation nav a')?.focus();
  }, [mobileOpen]);

  const currentPath = location.split('?')[0]!.split('#')[0]!;
  const isConsuming = /^\/(?:read|watch)\//.test(currentPath);

  useScrollRestoration(location, confirmed.incognito === true, !isConsuming);
  usePageLifecycle(
    useCallback((visible: boolean) => window.dispatchEvent(new CustomEvent('hp:page-visibility', { detail: { visible } })), []),
  );

  useEffect(() => {
    const onPop = () => setLocation(currentRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.themeChanging = 'true';
    root.dataset.theme = theme;
    root.dataset.coverBlur = String(confirmed.coverBlur === true);
    applySeedTheme(
      preferences.settings.seedColor as number | string | undefined,
      theme,
      isConsuming ? '#080b10' : undefined,
    );
    let secondFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        delete root.dataset.themeChanging;
      });
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (secondFrame) cancelAnimationFrame(secondFrame);
      delete root.dataset.themeChanging;
    };
  }, [theme, confirmed.coverBlur, preferences.settings.seedColor, isConsuming]);

  // Privacy and display preferences must not wait for a large library or offline queue.
  useLayoutEffect(() => {
    setThemeMode(resolveThemePreference(preferences.settings.theme));
  }, [preferences.settings.theme]);

  useLayoutEffect(() => {
    void setLanguage(String(confirmed.language ?? '')).catch(error => setSyncError(errorMessage(error)));
    if (confirmed.ageConfirmed === false) window.dispatchEvent(new Event('hp:recheck-session'));
    const incognito = confirmed.incognito === true;
    const notificationsEnabled = confirmed.notificationsEnabled === true;
    const coverBlur = confirmed.coverBlur === true;
    const previous = sharedStateStore.getSnapshot();
    if (previous.incognito !== incognito || previous.notificationsEnabled !== notificationsEnabled || previous.coverBlur !== coverBlur) {
      sharedStateStore.setState({ incognito, notificationsEnabled, coverBlur }, false);
    }
  }, [confirmed]);

  useEffect(() => {
    let live = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let pending = false;
    const openedAt = Date.now();
    const refresh = async () => {
      if (running) {
        pending = true;
        return;
      }
      running = true;
      const id = ++generation;
      try {
        const [library, downloads] = await Promise.all([allPages(api.library), api.downloadSummary()]);
        if (!live || id !== generation) return;
        sharedStateStore.setState(
          {
            collections: Object.fromEntries(library.map((item) => [workIdentityKey({ source: item.source, id: item.workId }), item])),
            collectionsReady: true,
            ...downloads,
          },
          false,
        );
        setSyncError('');
      } catch (error) {
        if (live) window.dispatchEvent(new CustomEvent('hp:sync-error', { detail: errorMessage(error) }));
      } finally {
        running = false;
        if (pending && live) {
          pending = false;
          schedule();
        }
      }
    };

    const colorScheme = matchMedia('(prefers-color-scheme: dark)');
    const themeChanged = () => {
      if (themePreference.current === 'system') setThemeMode(resolveThemePreference('system'));
    };
    colorScheme.addEventListener('change', themeChanged);
    window.addEventListener('languagechange', themeChanged);

    const changedTypes = new Set<string>();
    const appearanceKeys = new Set(['theme', 'seedColor', 'language', 'desktopScale']);
    let settingsVersion = 0;
    let refreshShared = false;
    let appearanceOnly = true;
    const schedule = (event?: Event | { eventType: string; payload?: Record<string, unknown> }) => {
      const update = event && 'eventType' in event ? event : undefined;
      const type = update?.eventType ?? 'sync.required';
      if (type === 'download.telemetry') return;
      const { keys, version } = update?.payload ?? {};
      const settings = type === 'account.updated' && Array.isArray(keys) && keys.length && typeof version === 'number';
      changedTypes.add(type);

      // Only ordinary settings patches carry both a version and a key list.
      // Restores and unknown events still invalidate all shared data.
      if (settings) {
        settingsVersion = Math.max(settingsVersion, version);
        if (!keys.every(key => appearanceKeys.has(key))) appearanceOnly = false;
      } else {
        appearanceOnly = false;
        if (type !== 'chapter.progressed') {
          refreshShared = true;
          generation++;
        }
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const reload = refreshShared;
        const detail = {
          eventTypes: [...changedTypes],
          settingsVersion: !reload && settingsVersion > 0 ? settingsVersion : undefined,
          appearanceOnly,
        };
        changedTypes.clear();
        settingsVersion = 0;
        refreshShared = false;
        appearanceOnly = true;
        window.dispatchEvent(new CustomEvent('hp:server-update', { detail }));
        if (reload) void refresh();
      }, 140);
    };

    const invalidateBrowse = () => clearBrowseSessions();
    window.addEventListener('hp:invalidate', invalidateBrowse);

    const progress = () => schedule({ eventType: 'chapter.progressed' });
    const committed = (event: Event) => {
      const { path, keys, settingsVersion: version } =
        (event as CustomEvent<{ path?: string; keys?: string[]; settingsVersion?: number }>).detail ?? {};
      if (path === '/api/v1/settings' && keys?.length && typeof version === 'number') {
        schedule({ eventType: 'account.updated', payload: { keys, version } });
        if (!keys.every(key => appearanceKeys.has(key))) sharedStateStore.notifyOtherTabs();
        return;
      }
      const historyOnly = /^\/api\/v1\/history(?:\/|$)/.test(path ?? '');
      sharedStateStore.notifyOtherTabs(historyOnly);
      if (historyOnly) progress();
      else schedule();
    };

    window.addEventListener('hp:committed', committed);
    window.addEventListener('hp:history-updated', progress);
    window.addEventListener('hp:invalidate', schedule);
    void refresh();
    const stop = subscribeEvents((event) => {
      handleBrowseSessionEvent(event);
      if (
        event.eventType === 'subscription.updated' &&
        event.payload?.contentId &&
        event.payload?.notify !== false &&
        Date.parse(event.createdAt ?? '') >= openedAt &&
        sharedStateStore.getSnapshot().notificationsEnabled
      ) {
        setNotice(t('订阅有新内容'));
      }
      schedule(event);
    }, undefined, initialSequence.current);

    return () => {
      live = false;
      colorScheme.removeEventListener('change', themeChanged);
      window.removeEventListener('languagechange', themeChanged);
      window.removeEventListener('hp:invalidate', invalidateBrowse);
      if (timer) clearTimeout(timer);
      stop();
      window.removeEventListener('hp:committed', committed);
      window.removeEventListener('hp:history-updated', progress);
      window.removeEventListener('hp:invalidate', schedule);
    };
  }, []);

  const rootDestinations = useRef<Record<string, string>>({});
  if (
    currentPath === '/discover' ||
    currentPath === '/' ||
    currentPath.startsWith('/domain/') ||
    (currentPath === '/subscriptions' && new URLSearchParams(window.location.search).get('view') !== 'updates')
  ) {
    rootDestinations.current['/discover'] = location;
  }
  if (currentPath === '/library' || currentPath === '/downloads') {
    rootDestinations.current[currentPath] = location;
  }

  const previousPath = useRef(window.location.pathname);
  useEffect(() => {
    const path = location.split('?')[0]!.split('#')[0]!;
    if (previousPath.current !== path) {
      previousPath.current = path;
      if (!location.includes('#')) document.getElementById('page-content')?.focus({ preventScroll: true });
    }
  }, [location]);

  const navigate = useCallback((to: string, replace = false) => {
    if (to === currentRoute()) return;
    if (!window.dispatchEvent(new CustomEvent('hp:before-navigate', { cancelable: true }))) return;
    if (window.history.state?.hpDismissId) {
      // 弹层已经占了一次历史记录。进入目标后，后退应直接抵达打开弹层的页面。
      window.history.replaceState({ hpFrom: currentRoute() }, '', to);
    } else if (replace) {
      window.history.replaceState({}, '', to);
    } else {
      recordInternalPush();
      window.history.pushState({ hpFrom: currentRoute() }, '', to);
    }
    setLocation(to);
    setMobileOpen(false);
  }, []);

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]')) return;
      if (document.querySelector('dialog[open],[aria-modal="true"]')) return;
      event.preventDefault();
      const field = [...document.querySelectorAll<HTMLInputElement>('.search-field > input')].find(input => input.getClientRects().length);
      if (field) {
        field.focus();
        field.select();
      } else navigate('/search#keyword');
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [navigate]);

  const active = window.location.pathname.startsWith('/offline/')
    ? '/downloads'
    : window.location.pathname.startsWith('/search')
      ? '/search'
      : routes.find((route) => window.location.pathname.startsWith(route.path))?.path ?? '/discover';

  const atHome = currentPath === '/' || currentPath === '/discover';
  const navigationControls = (
    <>
      <button
        type="button"
        className="desktop-navigation-toggle"
        aria-controls="mobile-navigation"
        aria-expanded={!navigationCollapsed}
        aria-label={t(navigationCollapsed ? '展开' : '收起') + ' ' + t('主导航')}
        title={t(navigationCollapsed ? '展开' : '收起') + ' ' + t('主导航')}
        onClick={toggleNavigation}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M9 4v16" />
          <path d={navigationCollapsed ? 'm13 9 3 3-3 3' : 'm16 9-3 3 3 3'} />
        </svg>
      </button>
      <button
        id="navigation-toggle"
        className="mobile-menu"
        type="button"
        aria-label={mobileOpen ? t('关闭导航') : t('打开导航')}
        aria-expanded={mobileOpen}
        aria-controls="mobile-navigation"
        onClick={() => setMobileOpen(!mobileOpen)}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>
    </>
  );

  const rootNavigation =
    /^\/(?:discover|domain(?:\/[^/?#]+)?|library|downloads|settings)?(?:[?#]|$)/.test(location) &&
    !(window.location.pathname === '/settings' && new URLSearchParams(window.location.search).has('section'));

  return (
    <PreferenceContext.Provider value={preferences.settings}>
      <SourceCatalog.Provider value={sourceNameState}>
        <SourceNames.Provider value={sourceNames}>
          <CategoryCatalog.Provider value={categoryCatalog}>
            <div
              data-navigation-collapsed={navigationCollapsed}
              className={'app-shell' + (rootNavigation ? ' has-root-navigation' : '') + (isConsuming ? ' is-consuming' : '')}
            >
              <aside
                onBlur={(event) => {
                  if (mobileOpen && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
                    setMobileOpen(false);
                  }
                }}
                id="mobile-navigation"
                className={'sidebar ' + (mobileOpen ? 'mobile-open' : '')}
                aria-label={t('主导航')}
              >
                {mobileOpen ? (
                  <button
                    className="chip nav-close"
                    onClick={() => {
                      setMobileOpen(false);
                      document.getElementById('navigation-toggle')?.focus();
                    }}
                  >
                    {t('关闭导航')}
                  </button>
                ) : null}
                <a className="brand" href="/discover" onClick={(event) => navigateClick(event, navigate, '/discover')}>
                  <span className="brand-mark">
                    <img src={appIcon} alt="" />
                  </span>
                  <span className="brand-copy">
                    <strong>HentaiPark</strong>
                  </span>
                </a>
                <nav>
                  {[
                    { label: '主导航', paths: ['/discover', '/search', '/sites', '/tavern'] },
                    { label: '我的', paths: ['/library', '/history', '/downloads', '/subscriptions'] },
                    { label: '更多', paths: ['/sources', '/settings'] },
                  ].map((group) => (
                    <section className="navigation-group" key={group.label}>
                      <span className="nav-heading">{t(group.label)}</span>
                      {group.paths.map((path) => {
                        const route = routes.find((item) => item.path === path)!;
                        return <NavLink key={path} route={route} active={active === path} navigate={navigate} />;
                      })}
                    </section>
                  ))}
                </nav>
                <div className="sidebar-footer desktop-preferences">
                  <div className="desktop-theme-options" role="group" aria-label={t('主题')}>
                    {(['light', 'dark'] as const).map((optionTheme) => (
                      <button
                        key={optionTheme}
                        type="button"
                        aria-pressed={theme === optionTheme}
                        onClick={() => setTheme(optionTheme)}
                      >
                        {t(optionTheme === 'light' ? '浅色' : '深色')}
                      </button>
                    ))}
                  </div>
                  <a
                    className="desktop-language"
                    title={t('界面语言')}
                    href="/settings?section=appearance"
                    onClick={(event) => navigateClick(event, navigate, '/settings?section=appearance')}
                  >
                    {languageNames[language]}
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                      <path d="m9 5 7 7-7 7" />
                    </svg>
                  </a>
                </div>
              </aside>

              <div className="main-column">
                <DesktopScrollTop />
                <header className={atHome ? 'home-status' : 'topbar'}>
                  {!atHome && <>
                    {navigationControls}
                    <DesktopBack location={location} navigate={navigate} />
                    <LocationTrail location={location} navigate={navigate} />
                  </>}
                  <div className="top-actions">
                    {!atHome && <a
                      className="workspace-search"
                      href="/search"
                      onClick={(event) => navigateClick(event, navigate, '/search')}
                      aria-label={t('全局搜索')}
                    >
                      <NavigationIcon name="/search" />
                      <span>{t('搜索')}</span>
                      <kbd aria-hidden="true">{/Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>
                    </a>}
                    <GlobalStatus syncError={syncError} navigate={navigate} />
                  </div>
                </header>

                <main id="main-content" className="content">
                  <a className="skip-link" href="#page-content">
                    {t('跳到页面内容')}
                  </a>
                  {syncError ? (
                    <StatusMessage tone="danger" title={t('状态同步失败')}>
                      {syncError}
                      <button className="chip" onClick={() => window.dispatchEvent(new Event('hp:invalidate'))}>
                        {t('重试同步')}
                      </button>
                    </StatusMessage>
                  ) : null}
                  {notice && shared.notificationsEnabled ? (
                    <StatusMessage title={notice}>
                      <a href="/subscriptions?view=updates" onClick={(event) => navigateClick(event, navigate, '/subscriptions?view=updates')}>
                        {t('查看订阅更新')}
                      </a>
                      <button className="chip" onClick={() => setNotice('')}>
                        {t('关闭通知')}
                      </button>
                    </StatusMessage>
                  ) : null}
                  <div id="page-content" tabIndex={-1}>
                    <RouterSwitch location={location} navigate={navigate} homeMenu={atHome ? navigationControls : null} />
                  </div>
                </main>
              </div>
              {rootNavigation ? (
                <MobileNav
                  destinations={rootDestinations.current}
                  active={active === '/subscriptions' ? '/discover' : active}
                  navigate={navigate}
                />
              ) : null}
            </div>
          </CategoryCatalog.Provider>
        </SourceNames.Provider>
      </SourceCatalog.Provider>
    </PreferenceContext.Provider>
  );
}

function LocationTrail({ location, navigate }: { location: string; navigate: (url: string) => void }) {
  const path = location.split('?')[0]!.split('#')[0]!;
  const parts = path.split('/');
  const nested = ['source', 'work', 'read', 'watch', 'channel', 'post', 'album'].includes(parts[1] ?? '');
  const source = nested ? decodeURIComponent(parts[2] ?? '') : '';
  const catalog = useContext(SourceCatalog);
  const record = catalog.data?.find(item => item.source === source);
  const fallback = !record && !catalog.loading ? source : '';
  const state = useAsync(
    signal => fallback ? api.source(fallback, signal) : Promise.resolve(undefined), [fallback],
  );
  const manifest = (record ?? state.data)?.manifest;
  const name = manifest ? pluginText(manifest, String(manifest.name ?? source)) : source;
  const category = parts[1] === 'domain' ? decodeURIComponent(parts[2] ?? '') : String(manifest?.category ?? '');
  const settingsSection = path === '/settings' ? new URLSearchParams(location.split('?')[1] ?? '').get('section') : null;
  const settingsTitle =
    settingsSection && Object.hasOwn(settingsSectionTitles, settingsSection)
      ? settingsSectionTitles[settingsSection as keyof typeof settingsSectionTitles]
      : undefined;
  const label =
    settingsTitle ??
    routes.find((route) => route.path === path)?.label ??
    (
      {
        domain: categoryLabels[category] ?? category,
        source: name,
        work: '作品详情',
        read: '阅读',
        watch: '播放',
        rankings: '榜单',
        channel: '频道',
        post: '帖子',
        album: '相册',
        tavern: '酒馆',
        offline: '离线内容',
        sites: '全部站点',
        history: '历史',
        'reverse-search': '图片反搜',
        logs: '诊断日志',
        licenses: '开源许可',
      } as Record<string, string>
    )[parts[1] ?? ''] ??
    '页面';
  const link = (href: string, text: string) => (
    <a href={href} onClick={(event) => navigateClick(event, navigate, href)}>
      {t(text)}
    </a>
  );
  return (
    <nav className="breadcrumbs" aria-label={t('当前位置')}>
      {path !== '/discover' && path !== '/' ? (
        <span className="breadcrumb-parent">
          {link('/discover', '发现')}
          <span aria-hidden="true">/</span>
        </span>
      ) : null}
      {settingsTitle ? (
        <span className="breadcrumb-parent">
          {link('/settings', '设置')}
          <span aria-hidden="true">/</span>
        </span>
      ) : null}
      {nested && category ? (
        <span className="breadcrumb-parent">
          {link(domainHref(category), categoryLabels[category] ?? category)}
          <span aria-hidden="true">/</span>
        </span>
      ) : null}
      {source && parts[1] !== 'source' ? (
        <span className="breadcrumb-parent">
          {link('/source/' + encodeURIComponent(source), name)}
          <span aria-hidden="true">/</span>
        </span>
      ) : null}
      <strong aria-current="page">{t(path === '/' ? '发现' : label)}</strong>
    </nav>
  );
}

function ConnectionNotice() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) window.dispatchEvent(new Event('hp:retry-read'));
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online ? null : (
    <aside className="connection-notice" role="status">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M3 3l18 18M2 9a15 15 0 0 1 3-2M9 5.4A15 15 0 0 1 22 9M5 13a10 10 0 0 1 4-2M14 10.5q3 .6 5 2.5M8.5 16.5a5 5 0 0 1 6.5-.4M12 20h.01" />
      </svg>
      <span>{t('浏览器离线。已载入的页面可以查看，读取实例文件和保存更改需要重新连接。')}</span>
    </aside>
  );
}

function GlobalStatus({ syncError, navigate }: { syncError: string; navigate: (to: string) => void }) {
  const shared = useSharedState();
  const updates = useAsync(() => api.subscriptions({ limit: 1 }), []);
  const unread = Number(updates.data?.unreadCount ?? 0);
  const pending = shared.pendingDownloads;
  return (
    <>
      {unread > 0 ? (
        <a
          className="chip"
          href="/subscriptions?view=updates"
          onClick={(event) => navigateClick(event, navigate, '/subscriptions?view=updates')}
        >
          {t('更新')} {unread}
        </a>
      ) : null}
      {pending > 0 ? (
        <a className="chip" href="/downloads" onClick={(event) => navigateClick(event, navigate, '/downloads')}>
          {t('下载')} {pending}
        </a>
      ) : null}
      {navigator.onLine && syncError ? (
        <span className="instance-status" role="status">
          {t('同步异常')}
        </span>
      ) : null}
    </>
  );
}

function NavLink({ route, active, navigate }: { route: Route; active: boolean; navigate: (to: string) => void }) {
  const href = route.href ?? route.path;
  return (
    <a
      href={href}
      className={'nav-link ' + (active ? 'active' : '')}
      title={t(route.label)}
      aria-current={active ? 'page' : undefined}
      onClick={(event) => navigateClick(event, navigate, href)}
    >
      <NavigationIcon name={route.path} className="nav-icon" />
      <span className="nav-label">{t(route.label)}</span>
    </a>
  );
}

function MobileNav({
  active,
  navigate,
  destinations,
}: {
  active: string;
  navigate: (to: string) => void;
  destinations: Record<string, string>;
}) {
  return (
    <nav className="mobile-nav" aria-label={t('移动端导航')}>
      {[
        { path: '/discover', label: '发现' },
        { path: '/library', label: '收藏' },
        { path: '/downloads', label: '下载' },
        { path: '/settings', label: '我的' },
      ].map((route) => (
        <NavLink
          key={route.path}
          route={{ ...route, href: destinations[route.path] ?? route.path }}
          active={active === route.path}
          navigate={navigate}
        />
      ))}
    </nav>
  );
}

function RouterSwitch({ location, navigate, homeMenu }: { location: string; navigate: (to: string) => void; homeMenu: ReactNode }) {
  const [path, search] = location.split('#')[0]!.split('?');
  const params = new URLSearchParams(search?.split('#')[0]);
  const query = params.get('q') ?? '';

  const isDiscoverRoot = path === '/' || path === '/discover';
  const isLibraryRoot = path === '/library';
  const isDownloadsRoot = path === '/downloads';
  const isSettingsRoot = path === '/settings';

  const [mountedRoots, setMountedRoots] = useState(() => ({
    discover: isDiscoverRoot,
    library: isLibraryRoot,
    downloads: isDownloadsRoot,
    settings: isSettingsRoot,
  }));

  useEffect(() => {
    const active = isDiscoverRoot ? 'discover' : isLibraryRoot ? 'library' : isDownloadsRoot ? 'downloads' : isSettingsRoot ? 'settings' : undefined;
    if (active) setMountedRoots(prev => prev[active] ? prev : { ...prev, [active]: true });
  }, [isDiscoverRoot, isLibraryRoot, isDownloadsRoot, isSettingsRoot]);

  const isAnyRoot = isDiscoverRoot || isLibraryRoot || isDownloadsRoot || isSettingsRoot;

  return (
    <>
      {mountedRoots.discover || isDiscoverRoot ? (
        <KeepAliveView active={isDiscoverRoot}>
          <DiscoverPage navigate={navigate} homeMenu={homeMenu} />
        </KeepAliveView>
      ) : null}
      {mountedRoots.library || isLibraryRoot ? (
        <KeepAliveView active={isLibraryRoot}>
          <LibraryPage
            navigate={navigate}
            view={params.get('view') === 'recent' ? 'recent' : 'favorites'}
            category={params.get('category') ?? ''}
          />
        </KeepAliveView>
      ) : null}
      {mountedRoots.downloads || isDownloadsRoot ? (
        <KeepAliveView active={isDownloadsRoot}>
          <DownloadsPage active={isDownloadsRoot} navigate={navigate} />
        </KeepAliveView>
      ) : null}
      {mountedRoots.settings || isSettingsRoot ? (
        <KeepAliveView active={isSettingsRoot}>
          <SettingsPage navigate={navigate} />
        </KeepAliveView>
      ) : null}

      {!isAnyRoot ? (
        <Suspense fallback={<StatusMessage title={t('正在加载')} />}>
          {path === '/open-comment' ? (
            <CommentLinkDestination />
          ) : path === '/game-download' ? (
            <GameDownloadRecovery />
          ) : path === '/sites' ? (
            <DiscoverPage sitesOnly navigate={navigate} />
          ) : path === '/history' ? (
            <LibraryPage view={params.get('mode') === 'continue' ? 'continue' : 'history'} category="" navigate={navigate} />
          ) : path.startsWith('/domain/') ? (
            <DiscoverPage key={path} category={decodeURIComponent(path.split('/')[2] ?? '')} navigate={navigate} />
          ) : path === '/rankings' ? (
            <RankingsPage search={search ?? ''} navigate={navigate} />
          ) : path === '/reverse-search' || (path === '/search' && params.get('mode') === 'reverse') ? (
            <ReverseSearch navigate={navigate} />
          ) : path === '/search' ? (
            <SearchPage
              selection={JSON.stringify({
                sources: params.getAll('sources'),
                mediaKind: params.get('mediaKind') ?? undefined,
                category: params.get('category') ?? undefined,
              })}
              initialKeywords={params.get('keywords') ?? ''}
              initialFilters={params.get('filters') ?? ''}
              initialQuery={query}
              initialScope={params.get('scope') ?? 'all'}
              initialSource={params.get('source') ?? ''}
              initialCursor={params.get('cursor') ?? ''}
              initialLimit={Number(params.get('limit') ?? '24')}
              initialView={
                params.get('view') === 'grouped'
                  ? 'grouped'
                  : params.get('view') === 'grid'
                    ? 'grid'
                    : params.get('view') === 'list'
                      ? 'list'
                      : 'grouped'
              }
              navigate={navigate}
            />
          ) : path.startsWith('/album/') ? (
            <AlbumPage key={path + '?' + (search ?? '')} source={decodeURIComponent(path.split('/')[2] ?? '')} search={search ?? ''} navigate={navigate} />
          ) : path === '/sources' ? (
            <SourcesPage navigate={navigate} />
          ) : path.startsWith('/source/') ? (
            <SourcePage
              key={decodeURIComponent(path.split('/')[2] ?? '')}
              source={decodeURIComponent(path.split('/')[2] ?? '')}
              navigate={navigate}
              renderEmbeddedReader={(parts, active) => (
                <ReaderPage key={JSON.stringify(parts)} active={active} embedded mode="watch" parts={parts} navigate={navigate} />
              )}
            />
          ) : path.startsWith('/work/') ? (
            <WorkPage
              key={path}
              parts={path.split('/').slice(2)}
              directory={params.get('directory') ?? undefined}
              requestedChapter={params.get('chapter') ?? undefined}
              navigate={navigate}
              renderArticleReader={(parts) => <ReaderPage key={parts.join(':')} mode="read" parts={parts} navigate={navigate} embedded />}
            />
          ) : path.startsWith('/read/') || path.startsWith('/watch/') ? (
            <ReaderPage
              key={JSON.stringify([path, params.get('page')])}
              requestedPage={Number(params.get('page'))}
              mode={path.startsWith('/watch/') ? 'watch' : 'read'}
              parts={path.split('/').slice(2)}
              navigate={navigate}
            />
          ) : path === '/subscriptions' ? (
            <SubscriptionsPage navigate={navigate} />
          ) : path.startsWith('/channel/') ? (
            <ChannelPage
              source={decodeURIComponent(path.split('/')[2] ?? '')}
              target={params.get('target') ?? undefined}
              kind={params.get('kind') ?? undefined}
              navigate={navigate}
            />
          ) : path.startsWith('/post/') ? (
            <PostPage source={decodeURIComponent(path.split('/')[2] ?? '')} workId={decodeURIComponent(path.split('/')[3] ?? '')} />
          ) : path === '/tavern' ? (
            <TavernLibraryPage />
          ) : path.startsWith('/offline/') ? (
            <OfflinePage taskId={decodeURIComponent(path.slice('/offline/'.length))} />
          ) : path === '/logs' ? (
            <LogsPage navigate={navigate} />
          ) : path === '/licenses' ? (
            <LicensesPage navigate={navigate} />
          ) : (
            <>
              <PageHeader title={t('页面不存在')} description={t('请检查链接，或返回发现继续浏览。')} />
              <a href="/discover" onClick={(event) => navigateClick(event, navigate, '/discover')}>
                {t('返回发现')}
              </a>
            </>
          )}
        </Suspense>
      ) : null}
    </>
  );
}

if (
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  !((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV)
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfirmProvider translate={t}>
      <ConnectionNotice />
      <SessionGate />
      <ToastHost />
    </ConfirmProvider>
  </StrictMode>,
);
