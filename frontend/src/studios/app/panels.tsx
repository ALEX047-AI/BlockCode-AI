/** Панели дока App Builder: структура раздела (слева) и свойства выбранного (справа). */
import type { DockPanelProps } from '../../shell/dockRegistry';
import { useAppBuilder } from './store';
import { usePT } from './i18n';
import { ElementTree, PropsInspector, UiPalette } from './UiDesigner';
import { FunctionEditor, ServiceList } from './BackendDesigner';
import { RouteList, TryIt } from './ApiDesigner';
import { EntityList, FieldInspector } from './DbDesigner';
import { PreviewSide } from './PreviewExport';
import { IssueList, PaneTitle } from './parts';
import { isEmptyModel } from './model';

function Inactive() {
  const pt = usePT();
  return <div className="ab-muted ab-pad">{pt('empty.title')}</div>;
}

export function AppSidePanel(_: DockPanelProps) {
  const pt = usePT();
  const section = useAppBuilder((s) => s.section);
  const model = useAppBuilder((s) => s.model);
  const ctl = useAppBuilder((s) => s.ctl);
  const issues = useAppBuilder((s) => s.serverIssues);
  if (!ctl || !model || isEmptyModel(model)) return <Inactive />;
  return (
    <div className="ab-dockpanel" data-testid="ab-side">
      {section === 'ui' && (
        <>
          <UiPalette />
          <ElementTree />
        </>
      )}
      {section === 'backend' && <ServiceList />}
      {section === 'api' && <RouteList />}
      {section === 'db' && <EntityList />}
      {(section === 'preview' || section === 'export') && (
        <>
          <PaneTitle>{pt('preview.diagnostics')}</PaneTitle>
          <IssueList issues={issues} empty={pt('preview.noIssues')} />
        </>
      )}
    </div>
  );
}

export function AppInspectorPanel(_: DockPanelProps) {
  const pt = usePT();
  const section = useAppBuilder((s) => s.section);
  const model = useAppBuilder((s) => s.model);
  const ctl = useAppBuilder((s) => s.ctl);
  const issues = useAppBuilder((s) => s.serverIssues);
  if (!ctl || !model || isEmptyModel(model)) return <Inactive />;
  return (
    <div className="ab-dockpanel" data-testid="ab-inspector">
      {section === 'ui' && <PropsInspector />}
      {section === 'backend' && <FunctionEditor />}
      {section === 'api' && <TryIt />}
      {section === 'db' && <FieldInspector />}
      {section === 'preview' && <PreviewSide />}
      {section === 'export' && (
        <>
          <PaneTitle>{pt('preview.diagnostics')}</PaneTitle>
          <IssueList issues={issues} empty={pt('preview.noIssues')} />
        </>
      )}
    </div>
  );
}
