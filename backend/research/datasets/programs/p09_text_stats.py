"""Статистика текста: частоты слов, самые частые, палиндромы."""

TEXT = """Шалаш стоит у реки. Казак ехал мимо шалаша,
а потом казак вернулся к реке и шалаш починил. Довод заказ потоп"""


def words(text):
    cleaned = ""
    for ch in text.lower():
        if ch.isalpha() or ch == " " or ch == "\n":
            cleaned += ch
    return cleaned.split()


def frequencies(items):
    counts = {}
    for item in items:
        counts[item] = counts.get(item, 0) + 1
    return counts


def top(counts, n):
    ordered = sorted(counts.items(), key=lambda pair: (-pair[1], pair[0]))
    return ordered[:n]


def palindromes(items):
    found = []
    for word in items:
        if len(word) > 2 and word == word[::-1] and word not in found:
            found.append(word)
    return found


ws = words(TEXT)
print("слов:", len(ws), "уникальных:", len(frequencies(ws)))
print("топ:", top(frequencies(ws), 3))
print("палиндромы:", palindromes(ws))
print("длиннейшее:", max(ws, key=len))
