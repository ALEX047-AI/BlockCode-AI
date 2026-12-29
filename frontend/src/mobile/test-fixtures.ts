/** Фикстуры тестов мобильной оболочки (граф, workflow). */
import type { UPGGraph, UPGNode, UPGEdge, Workflow } from '../api/types';

/* ------------------------------------------------------------ фикстуры */

const node = (id: string, kind: UPGNode['kind'], name: string, parent: string | null = null, file: string | null = null): UPGNode => ({
  id, kind, name, qualname: name, project_id: 'calc', parent, file, origin: 'static_analysis', confidence: 'confirmed', attrs: {},
} as UPGNode);
const edge = (id: string, kind: UPGEdge['kind'], source: string, target: string): UPGEdge => ({
  id, kind, source, target, origin: 'static_analysis', dynamic: false, confidence: 'confirmed', attrs: {},
} as UPGEdge);

export function sampleGraph(): UPGGraph {
  return {
    schema_version: '1', project_id: 'calc', generated_at: '', file_versions: {},
    nodes: [
      node('proj', 'Project', 'calc'),
      node('m:a', 'Module', 'app', 'proj', 'app.py'),
      node('m:b', 'Module', 'core', 'proj', 'core.py'),
      node('c:Calc', 'Class', 'Calc', 'm:b', 'core.py'),
      node('f:add', 'Method', 'add', 'c:Calc', 'core.py'),
      node('f:main', 'Function', 'main', 'm:a', 'app.py'),
    ],
    edges: [
      edge('e1', 'CONTAINS', 'proj', 'm:a'),
      edge('e2', 'IMPORTS', 'm:a', 'm:b'),
      edge('e3', 'DEPENDS_ON', 'm:a', 'm:b'),
      edge('e4', 'CALLS', 'f:main', 'f:add'),
      edge('e5', 'CALLS', 'f:main', 'f:add'),
    ],
  };
}

export function sampleWorkflow(): Workflow {
  const n = (id: string, type: string) => ({ id, type, title: id, config: {}, position: { x: 0, y: 0 } });
  const e = (id: string, s: string, port: string, t: string) => ({ id, source: s, source_port: port, target: t, target_port: 'in' });
  return {
    id: 'wf', name: 'wf', description: '', version: 1,
    nodes: [n('start', 'Trigger'), n('check', 'Condition'), n('yes', 'Notify'), n('no', 'Log'), n('end', 'Output')],
    edges: [e('e1', 'start', 'out', 'check'), e('e2', 'check', 'true', 'yes'), e('e3', 'check', 'false', 'no'), e('e4', 'yes', 'out', 'end'), e('e5', 'no', 'out', 'end')],
    permissions: { tools: [], api_hosts: [], allow_llm: false, allow_restricted_code: false },
    limits: { max_steps: 100, timeout_s: 30, max_llm_calls: 0 },
  };
}

