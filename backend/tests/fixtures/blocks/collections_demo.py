# mypy: ignore-errors
numbers = [1, 2, 3]
pair = (1, "a")
single = (1,)
empty = ()
mapping = {"a": 1, "b": [1, 2]}
first = numbers[0]
tail = numbers[1:]
step = numbers[::2]
window = numbers[1:-1]
copy = numbers[:]
numbers.append(4)
size = len(numbers)
value = mapping["a"]
mapping["c"] = 3
a, b = b, a
keys = list(mapping.keys())
point = numbers.__len__
