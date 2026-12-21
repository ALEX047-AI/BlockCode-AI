def bubble_sort(values):
    data = list(values)
    n = len(data)
    swaps = 0
    for i in range(n):
        for j in range(0, n - i - 1):
            if data[j] > data[j + 1]:
                data[j], data[j + 1] = data[j + 1], data[j]
                swaps += 1
    return data, swaps


result, count = bubble_sort([64, 34, 25, 12, 22, 11, 90])
print(result)
print("Перестановок:", count)
