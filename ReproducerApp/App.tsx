/**
 * Repro: RCTTextLayoutManager's truncation colour fix-up edits the text
 * storage (and so re-runs TextKit layout) on every draw of a truncated
 * <Text numberOfLines={n}>, even when the colours already match.
 *
 * See BUG.md.
 *
 * @format
 */

import { useEffect, useRef } from 'react';
import {
  FlatList,
  Pressable,
  Settings,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

const ROW_COUNT = 300;
// Every Nth row has a differently coloured span inside the truncated text,
// so the fix-up has real work to do there.
const COLOURED_EVERY = 10;

const LOREM =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod ' +
  'tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim ' +
  'veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea ' +
  'commodo consequat. Duis aute irure dolor in reprehenderit in voluptate ' +
  'velit esse cillum dolore eu fugiat nulla pariatur.';

type Row = { id: number; coloured: boolean };

const ROWS: Row[] = Array.from({ length: ROW_COUNT }, (_, id) => ({
  id,
  coloured: id % COLOURED_EVERY === 0,
}));

function RowView({ row }: { row: Row }) {
  return (
    <View style={[styles.row, row.coloured && styles.colouredRow]}>
      {/* Plain, single-colour, truncated: the common case. */}
      <Text style={styles.name} numberOfLines={1}>
        Row {row.id} name: a display name that is far too long to fit on one
        line
      </Text>
      {row.coloured ? (
        /* The blue span is cut off, so the truncated range is not all the
           same colour as the text before it. */
        <Text style={styles.body} numberOfLines={2}>
          Row {row.id} body: {LOREM}{' '}
          <Text style={styles.link}>#this-hashtag-is-truncated</Text>
        </Text>
      ) : (
        <Text style={styles.body} numberOfLines={2}>
          Row {row.id} body: {LOREM}
        </Text>
      )}
      <Text style={styles.meta} numberOfLines={1}>
        Row {row.id} meta: {LOREM}
      </Text>
    </View>
  );
}

function AppContent() {
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<Row>>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // Scrolls through the whole list once at a fixed speed, so every row is
  // drawn exactly once and runs are comparable.
  const autoScroll = () => {
    if (timer.current) clearInterval(timer.current);
    let offset = 0;
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    timer.current = setInterval(() => {
      offset += 40;
      listRef.current?.scrollToOffset({ offset, animated: false });
      if (offset > ROW_COUNT * 110) {
        clearInterval(timer.current!);
        timer.current = null;
      }
    }, 16);
  };

  // Launching with `-autoScroll 1` starts the auto-scroll by itself, for
  // hands-free runs (`xcrun simctl launch <udid> <bundle id> -autoScroll 1`).
  useEffect(() => {
    if (!Settings.get('autoScroll')) return;
    const t = setTimeout(autoScroll, 2000);
    return () => {
      clearTimeout(t);
      if (timer.current) clearInterval(timer.current);
    };
  }, []);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Text style={styles.title}>
          {ROW_COUNT} rows, 3 truncated Texts each
        </Text>
        <Pressable style={styles.button} onPress={autoScroll}>
          <Text style={styles.buttonText}>Auto-scroll</Text>
        </Pressable>
      </View>
      <FlatList
        ref={listRef}
        data={ROWS}
        keyExtractor={row => String(row.id)}
        renderItem={({ item }) => <RowView row={item} />}
      />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <AppContent />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'white' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#ccc',
  },
  title: { fontWeight: '600' },
  button: {
    backgroundColor: '#0a7aff',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  buttonText: { color: 'white', fontWeight: '600' },
  row: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#ddd',
  },
  colouredRow: { backgroundColor: '#f2f7ff' },
  name: { fontWeight: '700', fontSize: 15, color: '#111' },
  body: { fontSize: 15, color: '#222' },
  link: { color: '#0a7aff' },
  meta: { fontSize: 13, color: '#777' },
});
