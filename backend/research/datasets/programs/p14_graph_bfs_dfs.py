"""Графы: поиск в ширину и глубину, кратчайший путь, компоненты связности."""

GRAPH = {
    "A": ["B", "C"],
    "B": ["A", "D", "E"],
    "C": ["A", "F"],
    "D": ["B"],
    "E": ["B", "F"],
    "F": ["C", "E"],
    "G": ["H"],
    "H": ["G"],
}


def bfs(graph, start):
    visited = [start]
    queue = [start]
    while queue:
        node = queue.pop(0)
        for neighbour in graph[node]:
            if neighbour not in visited:
                visited.append(neighbour)
                queue.append(neighbour)
    return visited


def dfs(graph, node, visited):
    visited.append(node)
    for neighbour in graph[node]:
        if neighbour not in visited:
            dfs(graph, neighbour, visited)
    return visited


def shortest_path(graph, start, goal):
    previous = {start: None}
    queue = [start]
    while queue:
        node = queue.pop(0)
        if node == goal:
            break
        for neighbour in graph[node]:
            if neighbour not in previous:
                previous[neighbour] = node
                queue.append(neighbour)
    if goal not in previous:
        return None
    path = []
    node = goal
    while node is not None:
        path.append(node)
        node = previous[node]
    path.reverse()
    return path


def components(graph):
    seen = set()
    result = []
    for node in sorted(graph):
        if node not in seen:
            part = bfs(graph, node)
            seen.update(part)
            result.append(sorted(part))
    return result


print("BFS:", bfs(GRAPH, "A"))
print("DFS:", dfs(GRAPH, "A", []))
print("путь A→F:", shortest_path(GRAPH, "A", "F"))
print("путь A→G:", shortest_path(GRAPH, "A", "G"))
print("компоненты:", components(GRAPH))
