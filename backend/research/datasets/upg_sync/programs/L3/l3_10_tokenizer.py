class Token:
    def __init__(self, kind, text):
        self.kind = kind
        self.text = text

    def __repr__(self):
        return self.kind + ":" + self.text


class Lexer:
    def __init__(self, source):
        self.source = source
        self.pos = 0

    def tokens(self):
        out = []
        while self.pos < len(self.source):
            ch = self.source[self.pos]
            if ch.isspace():
                self.pos += 1
            elif ch.isdigit():
                start = self.pos
                while self.pos < len(self.source) and self.source[self.pos].isdigit():
                    self.pos += 1
                out.append(Token("NUM", self.source[start:self.pos]))
            elif ch in "+-*/()":
                out.append(Token("OP", ch))
                self.pos += 1
            else:
                out.append(Token("ERR", ch))
                self.pos += 1
        return out


def evaluate(tokens):
    total = 0
    sign = 1
    for t in tokens:
        if t.kind == "NUM":
            total += sign * int(t.text)
        elif t.text == "-":
            sign = -1
        elif t.text == "+":
            sign = 1
    return total


toks = Lexer("12 + 30 - 7 + x").tokens()
print(toks)
print(evaluate(toks))
