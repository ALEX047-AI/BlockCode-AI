text = "мама мыла раму мама"
counts = {}
for w in text.split():
    if w in counts:
        counts[w] += 1
    else:
        counts[w] = 1
for key in sorted(counts):
    print(key, counts[key])
