ALPHABET = "abcdefghijklmnopqrstuvwxyz"


def shift_char(ch, key):
    if ch not in ALPHABET:
        return ch
    idx = (ALPHABET.index(ch) + key) % len(ALPHABET)
    return ALPHABET[idx]


def encrypt(text, key):
    return "".join(shift_char(c, key) for c in text)


secret = encrypt("hello, world", 3)
print(secret)
print(encrypt(secret, -3))
