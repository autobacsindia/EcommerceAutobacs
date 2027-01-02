import { Fragment } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Card, LinkRow, T } from '../ui';
import { HR_LINKS } from './hrScreens';

export function HrLinks() {
  return HR_LINKS.map((g) => (
    <Fragment key={g.title}>
      <T kind="h2">{g.title}</T>
      <Card style={{ paddingVertical: 4 }}>
        {g.links.map((l, i) => (
          <LinkRow key={l.label} last={i === g.links.length - 1} label={l.label} onPress={() => router.navigate(l.to)}>
            <View style={{ flex: 1 }}><T kind="bodyBold">{l.label}</T><T kind="small">{l.hint}</T></View>
          </LinkRow>
        ))}
      </Card>
    </Fragment>
  ));
}
