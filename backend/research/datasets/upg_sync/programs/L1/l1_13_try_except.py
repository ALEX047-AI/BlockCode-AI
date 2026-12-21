data = ["10", "abc", "7", ""]
total = 0
for item in data:
    try:
        total += int(item)
    except ValueError:
        print("Пропуск:", repr(item))
print("Итог:", total)
