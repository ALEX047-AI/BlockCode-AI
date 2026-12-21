def normalize(text):
    out = ""
    for ch in text.lower():
        if ch.isalnum():
            out += ch
    return out


def is_palindrome(text):
    clean = normalize(text)
    return clean == clean[::-1]


phrases = ["А роза упала на лапу Азора", "Привет", "Лёша на полке клопа нашёл", "12321"]
for p in phrases:
    print(is_palindrome(p), p)
