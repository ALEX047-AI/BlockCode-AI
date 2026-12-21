TEXT = """быстрая коричневая лиса прыгает через ленивую собаку
лиса быстрая а собака ленивая"""


def tokenize(text):
    words = []
    for line in text.splitlines():
        for w in line.split():
            words.append(w.strip(".,!?"))
    return words


def frequencies(words):
    freq = {}
    for w in words:
        freq[w] = freq.get(w, 0) + 1
    return freq


def top(freq, n):
    items = sorted(freq.items(), key=lambda kv: (-kv[1], kv[0]))
    return items[:n]


for word, count in top(frequencies(tokenize(TEXT)), 3):
    print(word, count)
