pairs = [("груша", 3), ("яблоко", 1), ("слива", 2)]
pairs.sort(key=lambda p: p[1])
print(pairs)
print(sorted(pairs, key=lambda p: p[0])[0])
