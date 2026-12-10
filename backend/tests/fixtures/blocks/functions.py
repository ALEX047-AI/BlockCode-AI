# mypy: ignore-errors
def add(a, b):
    return a + b


def show(text):
    print(text)


def greet(name="мир", *args, excited=False, **kw) -> str:
    """Приветствие."""
    def inner(x):
        return x * 2
    return "Привет, " + name + str(inner(len(args)))


@cache
def cached(n):
    return n


result = add(1, 2)
show(result)
greet("Анна", excited=True)
value = max(add(1, 2), 3)
