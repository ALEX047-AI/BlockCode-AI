class StackError(Exception):
    pass


class Stack:
    def __init__(self):
        self._data = []

    def push(self, x):
        self._data.append(x)

    def pop(self):
        if not self._data:
            raise StackError("пустой стек")
        return self._data.pop()

    def __len__(self):
        return len(self._data)


def rpn(expression):
    st = Stack()
    for tok in expression.split():
        if tok in "+-*":
            b = st.pop()
            a = st.pop()
            if tok == "+":
                st.push(a + b)
            elif tok == "-":
                st.push(a - b)
            else:
                st.push(a * b)
        else:
            st.push(int(tok))
    return st.pop()


for e in ["3 4 + 2 *", "5 1 2 + 4 * + 3 -", "1 +"]:
    try:
        print(e, "=", rpn(e))
    except StackError as err:
        print(e, "ошибка:", err)
