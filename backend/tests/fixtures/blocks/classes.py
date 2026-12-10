class Shape:
    """Фигура."""
    sides: int = 0
    name = "shape"

    def __init__(self, w, h=1):
        self.w = w
        self.h = h  # высота

    def area(self) -> float:
        return self.w * self.h


class Square(Shape):
    def __init__(self, side):
        super().__init__(side, side)
        self.label: str = "квадрат"
