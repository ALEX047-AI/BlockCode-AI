grid = [[1, 2, 3], [4, 5, 6], [7, 8, 9]]
diag = 0
for i in range(3):
    diag += grid[i][i]
print("Диагональ:", diag)
print("Последняя строка:", grid[-1])
print("Центр:", grid[1][1])
