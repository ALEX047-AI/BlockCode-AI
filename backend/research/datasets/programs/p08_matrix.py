"""Матрицы на вложенных списках: умножение, транспонирование, определитель."""


def zeros(rows, cols):
    result = []
    for _ in range(rows):
        result.append([0] * cols)
    return result


def multiply(a, b):
    rows = len(a)
    cols = len(b[0])
    inner = len(b)
    result = zeros(rows, cols)
    for i in range(rows):
        for j in range(cols):
            total = 0
            for k in range(inner):
                total += a[i][k] * b[k][j]
            result[i][j] = total
    return result


def transpose(m):
    result = zeros(len(m[0]), len(m))
    for i in range(len(m)):
        for j in range(len(m[0])):
            result[j][i] = m[i][j]
    return result


def determinant(m):
    n = len(m)
    if n == 1:
        return m[0][0]
    if n == 2:
        return m[0][0] * m[1][1] - m[0][1] * m[1][0]
    det = 0
    for col in range(n):
        minor = []
        for row in m[1:]:
            minor.append(row[:col] + row[col + 1:])
        sign = 1 if col % 2 == 0 else -1
        det += sign * m[0][col] * determinant(minor)
    return det


a = [[1, 2, 3], [4, 5, 6]]
b = [[7, 8], [9, 10], [11, 12]]
print(multiply(a, b))
print(transpose(a))
print(determinant([[2, 0, 1], [1, 3, 2], [1, 1, 1]]))
