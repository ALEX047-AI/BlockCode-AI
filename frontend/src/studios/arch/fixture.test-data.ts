/** Тестовый UPG по мотивам calc_engine (структура как у реального backend, upg/1.1). */
import type { UPGEdge, UPGGraph, UPGNode } from '../../api/types';

const P = 'calc';

function node(id: string, kind: UPGNode['kind'], name: string, qualname: string, extra: Partial<UPGNode> = {}): UPGNode {
  return { id, kind, name, qualname, project_id: P, origin: 'static_analysis', confidence: 'confirmed', attrs: {}, ...extra };
}

let seq = 0;
function edge(kind: UPGEdge['kind'], source: string, target: string, extra: Partial<UPGEdge> = {}): UPGEdge {
  return { id: `e${++seq}:${kind}`, kind, source, target, origin: 'static_analysis', dynamic: false, confidence: 'confirmed', attrs: {}, ...extra };
}

export const IDS = {
  pkg: 'package:calc:calculator',
  modInit: 'module:calc:calculator',
  modEval: 'module:calc:calculator.evaluator',
  modOps: 'module:calc:calculator.ops',
  modErr: 'module:calc:calculator.errors',
  modMain: 'module:calc:main',
  calculate: 'function:calc:calculator::calculate',
  evaluator: 'class:calc:calculator.evaluator::Evaluator',
  evaluate: 'method:calc:calculator.evaluator::Evaluator.evaluate',
  applyOp: 'function:calc:calculator.ops::apply_op',
  calcError: 'class:calc:calculator.errors::CalcError',
  exception: 'class:calc:external::Exception',
  main: 'function:calc:main::main',
};

export function makeGraph(): UPGGraph {
  seq = 0;
  const r = (file: string, line: number, end: number) => ({ file, line, col: 0, end_line: end });
  const nodes: UPGNode[] = [
    node('project:calc:root', 'Project', 'calc', ''),
    node(IDS.pkg, 'Package', 'calculator', 'calculator'),
    node(IDS.modInit, 'Module', 'calculator', 'calculator', { file: 'calculator/__init__.py', range: r('calculator/__init__.py', 1, 16) }),
    node(IDS.modEval, 'Module', 'calculator.evaluator', 'calculator.evaluator', { file: 'calculator/evaluator.py', range: r('calculator/evaluator.py', 1, 17) }),
    node(IDS.modOps, 'Module', 'calculator.ops', 'calculator.ops', { file: 'calculator/ops.py', range: r('calculator/ops.py', 1, 14) }),
    node(IDS.modErr, 'Module', 'calculator.errors', 'calculator.errors', { file: 'calculator/errors.py', range: r('calculator/errors.py', 1, 6) }),
    node(IDS.modMain, 'Module', 'main', 'main', { file: 'main.py', range: r('main.py', 1, 17) }),
    node(IDS.calculate, 'Function', 'calculate', 'calculator.calculate', { file: 'calculator/__init__.py', parent: IDS.modInit, range: r('calculator/__init__.py', 9, 15) }),
    node(IDS.evaluator, 'Class', 'Evaluator', 'calculator.evaluator.Evaluator', { file: 'calculator/evaluator.py', parent: IDS.modEval, range: r('calculator/evaluator.py', 7, 16) }),
    node(IDS.evaluate, 'Method', 'evaluate', 'calculator.evaluator.Evaluator.evaluate', { file: 'calculator/evaluator.py', parent: IDS.evaluator, range: r('calculator/evaluator.py', 8, 16) }),
    node(IDS.applyOp, 'Function', 'apply_op', 'calculator.ops.apply_op', { file: 'calculator/ops.py', parent: IDS.modOps, range: r('calculator/ops.py', 3, 10) }),
    node(IDS.calcError, 'Class', 'CalcError', 'calculator.errors.CalcError', { file: 'calculator/errors.py', parent: IDS.modErr, range: r('calculator/errors.py', 4, 5) }),
    node(IDS.exception, 'Class', 'Exception', 'Exception', { attrs: { external: true } }),
    node(IDS.main, 'Function', 'main', 'main.main', { file: 'main.py', parent: IDS.modMain, range: r('main.py', 9, 14) }),
  ];
  const edges: UPGEdge[] = [
    edge('CONTAINS', IDS.pkg, IDS.modEval),
    edge('CONTAINS', IDS.pkg, IDS.modOps),
    edge('CONTAINS', IDS.pkg, IDS.modErr),
    edge('IMPORTS', IDS.modInit, IDS.modEval),
    edge('DEPENDS_ON', IDS.modInit, IDS.modEval),
    edge('IMPORTS', IDS.modEval, IDS.modOps),
    edge('IMPORTS', IDS.modEval, IDS.modErr),
    edge('IMPORTS', IDS.modMain, IDS.modInit),
    // Цикл: ops → evaluator (для теста подсветки циклов)
    edge('IMPORTS', IDS.modOps, IDS.modEval, { confidence: 'inferred' }),
    edge('INHERITS', IDS.calcError, IDS.exception, { confidence: 'inferred' }),
    edge('CALLS', IDS.main, IDS.calculate),
    edge('CALLS', IDS.calculate, IDS.evaluator),
    edge('CALLS', IDS.calculate, IDS.evaluate),
    edge('CALLS', IDS.evaluate, IDS.applyOp),
    edge('CALLS', IDS.evaluate, IDS.evaluate),
    // AI-вывод: evaluator использует CalcError
    { ...edge('USES', IDS.evaluator, IDS.calcError, { confidence: 'inferred' }), id: 'e:ai:uses', attrs: { ai_inferred: true, confidence_pct: 61 } },
    // Отклонённая AI-связь
    { ...edge('USES', IDS.main, IDS.applyOp, { confidence: 'inferred' }), id: 'e:ai:rejected', attrs: { ai_inferred: true, review: 'rejected' } },
    // Динамические рёбра исполнения
    edge('CALLS', IDS.main, IDS.calculate, { origin: 'execution', dynamic: true, attrs: { count: 4, run_id: 'run_1' } }),
    edge('CALLS', IDS.evaluate, IDS.applyOp, { origin: 'execution', dynamic: true, attrs: { count: 7, run_id: 'run_1' } }),
    edge('EXECUTES', IDS.modMain, IDS.main, { origin: 'execution', dynamic: true, attrs: { count: 1, run_id: 'run_1' } }),
    edge('EXECUTES', IDS.modMain, IDS.applyOp, { origin: 'execution', dynamic: true, attrs: { count: 7, run_id: 'run_1' } }),
  ];
  return { schema_version: 'upg/1.1', project_id: P, generated_at: '2026-12-10T10:00:00Z', file_versions: {}, nodes, edges };
}
