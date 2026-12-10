def loops(data, n):
    i = 0
    while i < n:
        i += 1
        if i == 3:
            continue
        if i > 7:
            break
    for k in range(0, n, 2):
        print(k)
    for k in range(1, n):
        pass
    for item in data:
        print(item)
    for key, value in data.items():
        print(key, value)
    for ch in "abc":
        print(ch)
    return i
