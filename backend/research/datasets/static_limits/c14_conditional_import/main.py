"""Условный импорт с псевдонимом: реализация выбирается во время исполнения."""

try:
    import fast_impl as impl
except ImportError:
    import slow_impl as impl


def main():
    print(impl.go())


main()
