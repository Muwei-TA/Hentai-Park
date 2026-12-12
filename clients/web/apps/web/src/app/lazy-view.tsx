import { use, useReducer, type FunctionComponent } from 'react';
import { StatusMessage } from '@hentai-park/design-system';
import { t } from '../i18n.js';

/**
 * Share a module promise across Suspense renders. A failed request should affect
 * only this view. Let the user retry without discarding forms on other tabs.
 */
export function lazyView<Props extends object>(load: () => Promise<FunctionComponent<Props>>) {
  const request = () => load().catch(() => undefined);
  let pending: ReturnType<typeof request> | undefined;

  return function DeferredView(props: Props) {
    const [, update] = useReducer(value => value + 1, 0);
    const View = use(pending ??= request());
    if (View) return <View {...props} />;

    const retry = () => {
      pending = request();
      update();
    };
    return (
      <StatusMessage tone="danger" title={t('加载失败')}>
        <div className="action-row">
          <button type="button" className="primary-link" onClick={retry}>{t('重试加载')}</button>
          <button type="button" className="chip" onClick={() => window.location.reload()}>{t('刷新页面')}</button>
        </div>
      </StatusMessage>
    );
  };
}
