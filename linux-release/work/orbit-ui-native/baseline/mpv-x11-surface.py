"""Own one embedded X11 video surface for the lifetime of the controller pipe."""
import ctypes as c
import json
import math
import sys

x11 = c.CDLL("libX11.so.6")
window = c.c_ulong
display = c.c_void_p

def bind(name, result, *types):
    method = getattr(x11, name)
    method.argtypes = types
    method.restype = result
    return method

open_display = bind("XOpenDisplay", display, c.c_char_p)
close_display = bind("XCloseDisplay", c.c_int, display)
create = bind("XCreateSimpleWindow", window, display, window, c.c_int, c.c_int,
              c.c_uint, c.c_uint, c.c_uint, c.c_ulong, c.c_ulong)
get_geometry = bind("XGetGeometry", c.c_int, display, window, c.POINTER(window),
                    c.POINTER(c.c_int), c.POINTER(c.c_int), *([c.POINTER(c.c_uint)] * 4))
place = bind("XMoveResizeWindow", c.c_int, display, window, c.c_int, c.c_int,
             c.c_uint, c.c_uint)
show = bind("XMapRaised", c.c_int, display, window)
hide = bind("XUnmapWindow", c.c_int, display, window)
sync = bind("XSync", c.c_int, display, c.c_int)

class Rectangle(c.Structure):
    _fields_ = [("x", c.c_short), ("y", c.c_short),
                ("width", c.c_ushort), ("height", c.c_ushort)]

shape = c.CDLL("libXext.so.6").XShapeCombineRectangles
shape.argtypes = [display, window, c.c_int, c.c_int, c.c_int,
                  c.POINTER(Rectangle), c.c_int, c.c_int, c.c_int]
shape.restype = None

def rounded_rectangles(x, y, width, height, top, bottom):
    """Convert CSS corner radii into horizontal strips for the X11 shape."""
    top = min(top, width // 2, height // 2)
    bottom = min(bottom, width // 2, height // 2)
    strips = []
    for offset in range(top):
        inset = round(top - math.sqrt(top * top - (top - offset - .5) ** 2))
        strips.append(Rectangle(x + inset, y + offset, width - 2 * inset, 1))
    strips.append(Rectangle(x, y + top, width, height - top - bottom))
    for offset in range(bottom):
        inset = round(bottom - math.sqrt(bottom * bottom - (offset + .5) ** 2))
        strips.append(Rectangle(x + inset, y + height - bottom + offset, width - 2 * inset, 1))
    return (Rectangle * len(strips))(*strips)

def run(parent):
    dpy = open_display(None)
    if not dpy:
        raise RuntimeError("No X11 or XWayland display")
    root = window()
    x, y = c.c_int(), c.c_int()
    width, height, border, depth = (c.c_uint() for _ in range(4))

    def geometry():
        return get_geometry(dpy, parent, *(c.byref(v) for v in (root,x,y,width,height,border,depth)))

    try:
        if not geometry():
            raise RuntimeError("Orbit has no X11 window to host video")
        child = create(dpy, parent, 0, 0, max(1, width.value),
                       max(1, height.value), 0, 0, 0)
        sync(dpy, 0)
        print(child, flush=True)
        visible = False
        for line in sys.stdin:
            if len(line) > 4096:
                continue
            rect = json.loads(line)
            if rect is None:
                if visible:
                    hide(dpy, child)
                    sync(dpy, 0)
                    visible = False
                continue
            if not geometry():
                return
            bounds, overlays = rect
            left, top, right, bottom = bounds
            x0 = round(left * width.value)
            y0 = round(top * height.value)
            w = max(1, round(right * width.value) - x0)
            h = max(1, round(bottom * height.value) - y0)
            place(dpy, child, x0, y0, w, h)
            area = Rectangle(0, 0, w, h)
            shape(dpy, child, 0, 0, 0, c.byref(area), 1, 0, 0)
            for left, top, right, bottom, *radii in overlays:
                x1 = max(0, round(left * width.value) - x0)
                y1 = max(0, round(top * height.value) - y0)
                x2 = min(w, round(right * width.value) - x0)
                y2 = min(h, round(bottom * height.value) - y0)
                if x2 > x1 and y2 > y1:
                    top_radius, bottom_radius = (round(radius * width.value) for radius in (radii or [0, 0]))
                    strips = rounded_rectangles(x1, y1, x2-x1, y2-y1, top_radius, bottom_radius)
                    shape(dpy, child, 0, 0, 0, strips, len(strips), 3, 0)
            if not visible:
                show(dpy, child)
                visible = True
            sync(dpy, 0)
    finally:
        close_display(dpy)

if __name__ == "__main__":
    run(int(sys.argv[1]))
