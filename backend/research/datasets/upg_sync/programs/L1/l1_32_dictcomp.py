words = ["кот", "собака", "ёж", "лошадь"]
lengths = {w: len(w) for w in words}
print(lengths)
longest = max(words, key=len)
print(longest)
