"""Drives Benny's body (GPIO 5) and mouth (GPIO 6) relays from JSON lines on stdin."""
import json
import random
import signal
import sys
import threading
import time


def main():
    try:
        from gpiozero import OutputDevice
        body = OutputDevice(5, active_high=True, initial_value=False)
        mouth = OutputDevice(6, active_high=True, initial_value=False)
    except Exception as e:
        for line in sys.stdin:
            try:
                request = json.loads(line)
            except Exception:
                continue
            print(json.dumps({'id': request.get('id'), 'error': 'motors unavailable: ' + str(e)}), flush=True)
        return

    lock = threading.Lock()
    state = {'talk': False, 'deadline': 0.0, 'body': False, 'mouth': False}
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())

    def reader():
        for line in sys.stdin:
            try:
                request = json.loads(line)
            except Exception:
                continue
            action = request.get('action')
            if action == 'talk':
                with lock:
                    state['talk'] = bool(request.get('on'))
                    state['deadline'] = time.monotonic() + 120
            elif action == 'body':
                with lock:
                    state['body'] = bool(request.get('on'))
            elif action == 'mouth':
                with lock:
                    state['mouth'] = bool(request.get('on'))
            else:
                print(json.dumps({'id': request.get('id'), 'error': 'unknown motor action'}), flush=True)
                continue
            print(json.dumps({'id': request.get('id'), 'ok': True}), flush=True)
        stop.set()

    threading.Thread(target=reader, daemon=True).start()
    applied_body = applied_mouth = None
    mouth_on = False
    next_toggle = 0.0
    try:
        while not stop.wait(0.02):
            now = time.monotonic()
            with lock:
                if state['talk'] and now >= state['deadline']:
                    state['talk'] = False
                talking = state['talk']
                explicit_body = state['body']
                explicit_mouth = state['mouth']
            if talking:
                if now >= next_toggle:
                    mouth_on = not mouth_on
                    next_toggle = now + (random.uniform(0.28, 0.42) if mouth_on else random.uniform(0.22, 0.34))
                on_body, on_mouth = True, mouth_on
            else:
                mouth_on = False
                next_toggle = 0.0
                on_body, on_mouth = explicit_body, explicit_mouth
            if on_body != applied_body:
                applied_body = on_body
                body.on() if on_body else body.off()
            if on_mouth != applied_mouth:
                applied_mouth = on_mouth
                mouth.on() if on_mouth else mouth.off()
    finally:
        body.off()
        mouth.off()
        body.close()
        mouth.close()


if __name__ == '__main__':
    main()
