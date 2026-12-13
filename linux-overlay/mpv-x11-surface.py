"""Own one embedded X11 video surface for the lifetime of the controller pipe."""
import ctypes as c
import json
import math
import os
import select
import sys

x11 = c.CDLL("libX11.so.6")
window = c.c_ulong
display = c.c_void_p
region = c.c_void_p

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
sync = bind("XSync", c.c_int, display, c.c_int)
flush = bind("XFlush", c.c_int, display)
watch = bind("XSelectInput", c.c_int, display, window, c.c_long)
connection = bind("XConnectionNumber", c.c_int, display)
pending = bind("XPending", c.c_int, display)
next_event = bind("XNextEvent", c.c_int, display, c.c_void_p)
STRUCTURE_NOTIFY_MASK = 1 << 17
CONFIGURE_NOTIFY = 22
DESTROY_NOTIFY = 17

class Rectangle(c.Structure):
    _fields_ = [("x", c.c_short), ("y", c.c_short),
                ("width", c.c_ushort), ("height", c.c_ushort)]

create_region = bind("XCreateRegion", region)
destroy_region = bind("XDestroyRegion", c.c_int, region)
add_rectangle = bind("XUnionRectWithRegion", c.c_int, c.POINTER(Rectangle), region, region)
subtract_region = bind("XSubtractRegion", c.c_int, region, region, region)
shape = c.CDLL("libXext.so.6").XShapeCombineRegion
shape.argtypes = [display, window, c.c_int, c.c_int, c.c_int, region, c.c_int]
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
    return strips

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
        # Let MPV initialize against a mapped parent. An empty shape keeps its
        # frame and input hidden until Orbit lays out the video and controls.
        def hide():
            empty = create_region()
            try:
                shape(dpy, child, 0, 0, 0, empty, 0)
            finally:
                destroy_region(empty)

        hide()
        show(dpy, child)
        watch(dpy, parent, STRUCTURE_NOTIFY_MASK)
        sync(dpy, 0)
        print(child, flush=True)
        rendered = None
        placement = None

        def render(rect):
            nonlocal rendered, placement
            if rect is None:
                if rendered is not None:
                    hide()
                    flush(dpy)
                    rendered = None
                return True
            if not geometry():
                return False
            dimensions = (width.value, height.value, rect)
            if rendered == dimensions:
                return True
            bounds, overlays = rect
            left, top, right, bottom = bounds
            x0 = round(left * width.value)
            y0 = round(top * height.value)
            w = max(1, round(right * width.value) - x0)
            h = max(1, round(bottom * height.value) - y0)
            next_placement = (x0, y0, w, h)
            if next_placement != placement:
                place(dpy, child, *next_placement)
                placement = next_placement
            # Apply all cutouts at once so XWayland never sees a transient full
            # window shape while the player moves between menus.
            visible = create_region()
            cutouts = create_region()
            try:
                add_rectangle(c.byref(Rectangle(0, 0, w, h)), visible, visible)
                for left, top, right, bottom, *radii in overlays:
                    x1 = max(0, round(left * width.value) - x0)
                    y1 = max(0, round(top * height.value) - y0)
                    x2 = min(w, round(right * width.value) - x0)
                    y2 = min(h, round(bottom * height.value) - y0)
                    if x2 > x1 and y2 > y1:
                        top_radius, bottom_radius = (round(radius * width.value) for radius in (radii or [0, 0]))
                        for strip in rounded_rectangles(x1, y1, x2-x1, y2-y1, top_radius, bottom_radius):
                            add_rectangle(c.byref(strip), cutouts, cutouts)
                subtract_region(visible, cutouts, visible)
                shape(dpy, child, 0, 0, 0, visible, 0)
            finally:
                destroy_region(cutouts)
                destroy_region(visible)
            flush(dpy)
            rendered = dimensions
            return True

        # A window manager can finish resizing the native parent after the
        # last renderer resize message. Refit the latest shape on native
        # geometry events as well as new control bounds from the renderer.
        pipe = sys.stdin.fileno()
        display_fd = connection(dpy)
        event = (c.c_long * 24)()
        event_type = c.cast(event, c.POINTER(c.c_int))
        buffer = b""
        rect = None
        while True:
            ready, _, _ = select.select([pipe, display_fd], [], [], 0 if pending(dpy) else None)
            configured = False
            while pending(dpy):
                next_event(dpy, event)
                if event_type[0] == DESTROY_NOTIFY:
                    return
                configured |= event_type[0] == CONFIGURE_NOTIFY
            if pipe in ready:
                chunk = os.read(pipe, 8192)
                if not chunk:
                    return
                *lines, buffer = (buffer + chunk).split(b"\n")
                for line in lines:
                    if 0 < len(line) <= 4096:
                        rect = json.loads(line)
                        configured = True
            if configured and not render(rect):
                return
    finally:
        close_display(dpy)

if __name__ == "__main__":
    run(int(sys.argv[1]))
