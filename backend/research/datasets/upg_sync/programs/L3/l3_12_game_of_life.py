class Life:
    def __init__(self, cells, size):
        self.cells = set(cells)
        self.size = size

    def neighbours(self, r, c):
        count = 0
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                if dr == 0 and dc == 0:
                    continue
                if (r + dr, c + dc) in self.cells:
                    count += 1
        return count

    def step(self):
        nxt = set()
        for r in range(self.size):
            for c in range(self.size):
                n = self.neighbours(r, c)
                if (r, c) in self.cells:
                    if n in (2, 3):
                        nxt.add((r, c))
                elif n == 3:
                    nxt.add((r, c))
        self.cells = nxt

    def render(self):
        for r in range(self.size):
            line = ""
            for c in range(self.size):
                line += "#" if (r, c) in self.cells else "."
            print(line)


life = Life([(1, 0), (1, 1), (1, 2)], 4)
for generation in range(3):
    print("Поколение", generation)
    life.render()
    life.step()
