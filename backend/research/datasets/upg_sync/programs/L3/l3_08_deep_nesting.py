def classify(grid):
    result = {}
    for r, row in enumerate(grid):
        for c, value in enumerate(row):
            if value > 0:
                if value % 2 == 0:
                    if value > 10:
                        result[(r, c)] = "большое чётное"
                    else:
                        result[(r, c)] = "малое чётное"
                else:
                    result[(r, c)] = "нечётное"
    return result


grid = [[1, 12, 0], [4, -3, 15], [22, 6, 7]]
labels = classify(grid)
for key in sorted(labels):
    print(key, labels[key])
