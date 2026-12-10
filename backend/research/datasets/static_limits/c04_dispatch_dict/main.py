"""Диспетчеризация через словарь функций."""


def do_add(a, b):
    return a + b


def do_mul(a, b):
    return a * b


ACTIONS = {"add": do_add, "mul": do_mul}


def dispatch(name, a, b):
    return ACTIONS[name](a, b)


def main():
    print(dispatch("add", 2, 3), dispatch("mul", 2, 3))


main()
