"""Вызов из строки кода: eval/exec."""


def secret():
    return 42


def main():
    print(eval("secret()"))
    exec("print(secret())")


main()
