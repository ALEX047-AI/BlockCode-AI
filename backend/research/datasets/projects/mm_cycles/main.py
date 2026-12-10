"""Циклические зависимости модулей и многоуровневое наследование между модулями."""

import alpha
from a_child import Child

print(alpha.start(3))
print(Child().run())
