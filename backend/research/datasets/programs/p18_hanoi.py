"""Ханойские башни: рекурсия и проверка числа ходов 2^n - 1."""

moves = []


def hanoi(n, source, target, spare):
    if n == 0:
        return
    hanoi(n - 1, source, spare, target)
    moves.append((n, source, target))
    hanoi(n - 1, spare, target, source)


for disks in [1, 2, 3, 5]:
    moves.clear()
    hanoi(disks, "A", "C", "B")
    print(disks, "дисков:", len(moves), "ходов, ожидалось", 2 ** disks - 1)
moves.clear()
hanoi(3, "A", "C", "B")
for move in moves:
    print("диск %d: %s → %s" % move)
