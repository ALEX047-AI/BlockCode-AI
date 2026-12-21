values = [12, 45, 7, 23, 56, 89, 34]
best = values[0]
position = 0
for idx in range(len(values)):
    if values[idx] > best:
        best = values[idx]
        position = idx
print("Наибольшее", best, "на позиции", position)
