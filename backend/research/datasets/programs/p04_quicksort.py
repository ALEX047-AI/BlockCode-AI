"""Быстрая сортировка (функциональная и на месте) и проверка упорядоченности."""


def quicksort(items):
    if len(items) <= 1:
        return items
    pivot = items[len(items) // 2]
    less = [x for x in items if x < pivot]
    equal = [x for x in items if x == pivot]
    greater = [x for x in items if x > pivot]
    return quicksort(less) + equal + quicksort(greater)


def partition(data, low, high):
    pivot = data[high]
    i = low - 1
    for j in range(low, high):
        if data[j] <= pivot:
            i += 1
            data[i], data[j] = data[j], data[i]
    data[i + 1], data[high] = data[high], data[i + 1]
    return i + 1


def quicksort_inplace(data, low, high):
    if low < high:
        p = partition(data, low, high)
        quicksort_inplace(data, low, p - 1)
        quicksort_inplace(data, p + 1, high)


def is_sorted(items):
    return all(items[i] <= items[i + 1] for i in range(len(items) - 1))


numbers = [33, 10, 55, 71, 29, 3, 18, 42, 10, 1]
print(quicksort(numbers))
copy = list(numbers)
quicksort_inplace(copy, 0, len(copy) - 1)
print(copy, is_sorted(copy), is_sorted(numbers))
