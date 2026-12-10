# mypy: ignore-errors
def f(x):
    if x:  # header
        y = [i for i in x]; z = 1  # tail
        with open("a") as fh:
            text = """внутри
  raw-блока"""
            other = 1
    else:  # else-comment
        pass
    a = 1; b = [j for j in a]
    total = 1 + \
        2
    q = (1 +
         2)
    return f"{x:{y}}"


@dataclass
class P:
    x: int = 0


async def g():
    await h()
