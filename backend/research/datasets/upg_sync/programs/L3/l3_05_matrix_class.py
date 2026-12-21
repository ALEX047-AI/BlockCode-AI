class Matrix:
    def __init__(self, rows):
        self.rows = rows

    def shape(self):
        return len(self.rows), len(self.rows[0])

    def transpose(self):
        r, c = self.shape()
        out = []
        for j in range(c):
            line = []
            for i in range(r):
                line.append(self.rows[i][j])
            out.append(line)
        return Matrix(out)

    def __add__(self, other):
        out = []
        for a, b in zip(self.rows, other.rows):
            line = []
            for x, y in zip(a, b):
                line.append(x + y)
            out.append(line)
        return Matrix(out)

    def __repr__(self):
        return "Matrix(" + repr(self.rows) + ")"


m = Matrix([[1, 2, 3], [4, 5, 6]])
print(m.shape())
print(m.transpose())
print(m + m)
