def zeros(rows, cols):
    result = []
    for _ in range(rows):
        result.append([0] * cols)
    return result


def multiply(a, b):
    out = zeros(len(a), len(b[0]))
    for i in range(len(a)):
        for j in range(len(b[0])):
            for k in range(len(b)):
                out[i][j] += a[i][k] * b[k][j]
    return out


A = [[1, 2], [3, 4]]
B = [[5, 6], [7, 8]]
for row in multiply(A, B):
    print(row)
