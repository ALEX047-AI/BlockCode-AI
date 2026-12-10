/**
 * Mob-4: предпросмотр приложения проекта на реальном размере телефона. HTML из /app/preview
 * в iframe sandbox="allow-scripts" (без allow-same-origin) через srcdoc.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AppWindow, RefreshCw } from 'lucide-react';
import { Banner, Button, EmptyState, Select, SkeletonRows } from '../../ds';
import { mapi, mk, useAppModel, useAppPreview } from '../data';
import { useMt } from '../i18n';
import { AppBar, errText } from '../ui';

export default function PreviewScreen({ pid }: { pid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const app = useAppModel(pid);
  const pages = app.data?.ui.pages ?? [];
  const [page, setPage] = useState('');
  const preview = useAppPreview(pid, page);
  const demo = useMutation({
    mutationFn: () => mapi.demoApp(pid),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: mk.app(pid) });
      void qc.invalidateQueries({ queryKey: ['project', pid, 'app-preview'] });
    },
  });
  const empty = !!app.data && pages.length === 0;
  return (
    <div className="bc-m-screen" data-testid="m-preview">
      <AppBar
        title={mt('preview.title', { name: app.data?.name ?? pid })}
        onBack={() => navigate(`/?p=${encodeURIComponent(pid)}`)}
        actions={<Button size="lg" icon={RefreshCw} aria-label={mt('preview.reload')} onClick={() => void preview.refetch()} />}
      />
      <div className="bc-m-scroll" data-m-scroll>
        {pages.length > 1 && (
          <div className="bc-m-pad">
            <Select label={mt('preview.page')} value={page || pages[0].id} options={pages.map((p) => ({ value: p.id, label: `${p.name} · ${p.route}` }))} onChange={setPage} />
          </div>
        )}
        {(app.isLoading || preview.isLoading) && <div className="bc-m-pad"><SkeletonRows rows={8} /></div>}
        {(app.error || preview.error) && <div className="bc-m-pad"><Banner kind="err" title={mt('preview.failed')}>{errText(app.error ?? preview.error)}</Banner></div>}
        {empty && (
          <EmptyState
            icon={AppWindow}
            title={mt('preview.empty')}
            description={mt('preview.emptyDesc')}
            actions={<Button size="lg" loading={demo.isPending} onClick={() => demo.mutate()}>{mt('preview.loadDemo')}</Button>}
          />
        )}
        {demo.error && <div className="bc-m-pad"><Banner kind="err">{errText(demo.error)}</Banner></div>}
        {preview.data && !empty && (
          <div className="bc-m-preview">
            <iframe
              title={mt('preview.frame')}
              sandbox="allow-scripts"
              srcDoc={preview.data.html}
              className="bc-m-preview__frame"
              data-testid="m-preview-frame"
            />
          </div>
        )}
        <p className="bc-m-pad bc-faint bc-m-para">{mt('preview.note')}</p>
      </div>
    </div>
  );
}
