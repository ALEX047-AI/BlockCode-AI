names = ["Аня", "Боря", "Вика"]
scores = [91, 78, 85]
for i, (name, score) in enumerate(zip(names, scores), start=1):
    print(i, name, score)
print(list(zip(scores, names))[0])
