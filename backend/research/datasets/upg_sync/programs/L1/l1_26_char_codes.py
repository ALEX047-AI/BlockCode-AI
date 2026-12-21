word = "BlockCode"
codes = []
for ch in word:
    codes.append(ord(ch))
print(codes)
print(chr(codes[0] + 1), sum(codes) % 100)
