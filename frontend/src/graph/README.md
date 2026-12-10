# src/graph — общий графовый модуль (React Flow + ELK)

Переиспользуемая основа холстов: Architecture Map (`studios/arch`), позже — Agent Studio и DB Designer.
Модуль не знает про UPG: студия строит `GraphModel` из своих данных и отдаёт её холсту.

```ts
import { GraphCanvas, useGraphLayout, Legend, applyFilters, collapseGroups, type GraphModel } from '../../graph';

const model: GraphModel = {
  nodes: [{ id: 'a', kind: 'mod', label: 'calculator', sublabel: '5 мод.', group: 'pkg' }, { id: 'b', kind: 'fn', label: 'apply_op()' }],
  edges: [{ id: 'ab', source: 'a', target: 'b', variant: 'dynamic', label: '7×' }],
  groups: [{ id: 'pkg', label: 'calculator' }],
};
const { layout, pending, error } = useGraphLayout(model, 'RIGHT');   // ELK, пересчёт только при смене структуры
<GraphCanvas model={model} layout={layout} direction="RIGHT" ariaLabel="Карта" selectedId={sel}
  onSelectNode={setSel} onOpenNode={open} apiRef={apiRef}>
  <Legend edges={[{ variant: 'confirmed', label: 'подтверждённая' }]} />
</GraphCanvas>
```

## Модель (`types.ts`)

| Тип | Назначение |
|---|---|
| `GNode` | `kind` (`mod` □, `cls` ◇, `fn` ○, `dat` ▬, `ui` ▢, `ag` ⌂, `ext` ·) — форма + цвет `--n-*`; `group` — рамка PackageFrame; `badge`, `ai` (пунктир `--ai` + метка AI), `error` (рамка `--err`), `lens` — содержимое, раскрытое на месте; `view` — свой тип узла React Flow; `width/height` — явный размер. |
| `GEdge` | `variant`: `confirmed` (сплошная `--fg2`), `heuristic` (пунктир `--fg3`), `aiInferred` (пунктир `--ai`), `dynamic` (точки `--ok`), `focus` (`--acc`), `bundle` (пучок ×N). `cycle` — ребро цикла (`--err`); `members` — исходные id (пучки); `data.tags` — признаки для фильтров (например, `origin:execution`). |
| `GGroup` | Группа (пакет/файл/подграф агента). |

Стили — `styles.ts` (`EDGE_STYLES` = `tokens.json → semantic.edge`, `NODE_KINDS`), только `var(--token)`.

## Преобразования (`transform.ts`, чистые функции)

- `applyFilters(model, { hiddenNodeKinds, hiddenEdgeVariants, hiddenEdgeTags })`, `searchGraph(model, q)` → id по релевантности.
- `collapseGroups(model, ids)` — группа → один узел `group:<id>`, рёбра переадресуются и собираются в пучки «×N»;
  `bundleEdges(edges)`; `autoCollapsedGroups(model, expanded, 150)` — автосвёртка больших графов (> 150 узлов).
- `neighborhood(edges, id, 1 | 2 | 'all')` — фокус; `stronglyConnected`, `markCycles` — циклы зависимостей.

## Раскладка (`layout.ts`)

`layoutGraph(model, { direction })` — ELK `layered`, группы — составные узлы (`INCLUDE_CHILDREN`). Считается
**в web worker** (`elkjs/lib/elk-worker.min.js` как классический воркер); если `Worker` недоступен или воркер не
ответил за 8 с — **в основном потоке** (`elk.bundled.js`). Где считалось — `LayoutResult.engine`
(`worker | main | custom`), показывайте это в UI. `setLayoutEngine(fn)` подменяет движок (тесты, свои алгоритмы).
Координаты узлов группы — относительно группы (как `parentId` в React Flow).

## Холст (`GraphCanvas.tsx`)

React Flow с узлами `bcnode` (GraphNode), `bcgroup` (PackageFrame), рёбрами `bcedge`; мини-карта, фон-сетка.
Подписи рёбер и подзаголовки узлов скрываются при масштабе < `labelsMinZoom` (60 %), пучки «×N» видны всегда.
Пропсы состояния: `selectedId`, `selectedEdgeId`, `focus` (Set — остальное приглушено), `matches` (поиск),
`flashId` (подсветка reveal). Колбэки: `onSelectNode`, `onSelectEdge`, `onOpenNode` (двойной щелчок),
`callbacks.onToggleGroup` / `onLensItem`. Императивно (`apiRef`): `centerOn(id) → HTMLElement`, `fit`, `zoomIn/Out`.
Свои типы узлов — `nodeTypes={{ bccode: CodeFrame }}` + `GNode.view = 'bccode'`; общие части узла —
`GraphHandles`, `NodeShapeGlyph`, `nodeStateClass`.

## Экспорт (`export.ts`)

`graphToSvg(model, layout, direction, domColorResolver())` — SVG по модели и раскладке (без снимка DOM, цвета
токенов разрешаются в момент экспорта); `svgToPngBlob(svg)` — PNG через canvas; `downloadSvg`, `downloadBlob`.

Тесты: `graph.test.ts` (стили по токенам, фильтры, пучки, автосвёртка, фокус, циклы, ELK, React Flow, SVG).
