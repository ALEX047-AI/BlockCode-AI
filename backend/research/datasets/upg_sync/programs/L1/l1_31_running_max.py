readings = [3, 7, 2, 9, 4, 11, 1]
current = readings[0]
history = []
for r in readings:
    if r > current:
        current = r
    history.append(current)
print(history)
