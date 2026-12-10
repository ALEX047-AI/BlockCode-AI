squares = [x * x for x in range(10)]
evens = {n for n in squares if n % 2 == 0}
key = lambda item: item[1]


def read(path):
    with open(path) as fh:
        text = fh.read()
    data = {
        "a": 1,  # пояснение
        "b": 2,
    }
    first, *rest = data
    return text


async def fetch():
    await read("x")


total = count = 0
